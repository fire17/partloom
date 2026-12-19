import SwiftUI
import UniformTypeIdentifiers
import WebKit

@main
struct PartloomApp: App {
    var body: some Scene {
        WindowGroup { WindowView() }
    }
}

struct WindowView: View {
    @StateObject private var studio = Studio()
    var body: some View {
        Browser(studio: studio)
            .preferredColorScheme(.dark)
            .task { await Task.yield(); studio.start() }
            .onOpenURL { studio.open($0) }
            .alert("Partloom", isPresented: $studio.failed) {
                Button("OK", role: .cancel) {}
            } message: { Text("Choose a readable STL file up to 15 MB.") }
    }
}

struct Browser: UIViewRepresentable {
    let studio: Studio
    func makeUIView(context: Context) -> WKWebView { studio.view }
    func updateUIView(_ view: WKWebView, context: Context) {}
}

@MainActor final class Studio: NSObject, ObservableObject, WKNavigationDelegate {
    let view: WKWebView
    @Published var failed = false
    private let home = URL(string: "https://3d.akeyo.io/")!
    private let offline = Bundle.main.url(forResource: "Studio", withExtension: "html")!
    private var ready = false
    private var local = false
    private var revision = 0
    private var pending: (String, Data)?
    private let maxSize = 15 * 1024 * 1024

    override init() {
        let configuration = WKWebViewConfiguration()
        let script = """
          const style = document.createElement('style')
          style.textContent = '#install {display:none!important}'
          document.head.append(style)
          """
        configuration.userContentController.addUserScript(WKUserScript(source: script,
            injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        view = WKWebView(frame: .zero, configuration: configuration)
        super.init()
        view.navigationDelegate = self
        view.isOpaque = false
        view.backgroundColor = UIColor(white: 0.08, alpha: 1)
    }

    func start() {
        guard view.url == nil, !view.isLoading else { return }
        #if targetEnvironment(simulator)
        if ProcessInfo.processInfo.environment["PARTLOOM_TEST_STL"] == "1" {
            NSLog("Testing offline STL document")
            useOffline()
            open(Bundle.main.url(forResource: "sample", withExtension: "stl")!)
            return
        }
        #endif
        view.load(URLRequest(url: home, timeoutInterval: 8))
    }

    private func useOffline() {
        guard !local else { return }
        local = true
        ready = false
        view.loadFileURL(offline, allowingReadAccessTo: offline)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                 withError error: Error) { useOffline() }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!,
                 withError error: Error) { useOffline() }

    private func trusted(_ url: URL?) -> Bool {
        guard let url else { return false }
        if local { return url.isFileURL && url.standardizedFileURL == offline.standardizedFileURL }
        return url.scheme == "https" && url.host == home.host && (url.port == nil || url.port == 443)
            && (url.path == "/" || url.path == "/index.html")
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if trusted(action.request.url) && action.targetFrame?.isMainFrame == true {
            decisionHandler(.allow)
        } else {
            decisionHandler(.cancel)
            if action.navigationType == .linkActivated, let url = action.request.url,
               url.scheme == "https" { UIApplication.shared.open(url) }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard trusted(webView.url) else { return }
        #if targetEnvironment(simulator)
        NSLog("Studio navigation finished")
        #endif
        webView.evaluateJavaScript("!!document.querySelector('#stl')?.onchange") { [weak self] value, _ in
            guard let self else { return }
            #if targetEnvironment(simulator)
            NSLog("STL importer ready: %@", String(describing: value))
            #endif
            if value as? Bool == true {
                self.ready = true
                self.deliver()
            } else { self.useOffline() }
        }
    }

    func open(_ url: URL) {
        revision += 1
        pending = nil
        guard url.isFileURL && url.pathExtension.lowercased() == "stl" else { failed = true; return }
        let ticket = revision
        let limit = maxSize
        Task {
            let bytes = await Task.detached(priority: .userInitiated) { () -> Data? in
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                var result: Data?
                var problem: NSError?
                NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &problem) { file in
                    guard let reader = try? FileHandle(forReadingFrom: file) else { return }
                    defer { try? reader.close() }
                    if let data = try? reader.read(upToCount: limit + 1), !data.isEmpty,
                       data.count <= limit { result = data }
                }
                return result
            }.value
            guard ticket == revision else { return }
            guard let bytes else { failed = true; return }
            #if targetEnvironment(simulator)
            NSLog("STL data ready")
            #endif
            pending = (url.lastPathComponent, bytes)
            deliver()
        }
    }

    private func deliver() {
        guard ready, trusted(view.url), let (filename, data) = pending else { return }
        pending = nil
        let check = """
          const field = document.getElementById('stl')
          const file = new File([Uint8Array.from(atob(content), c=>c.charCodeAt(0))],
                                 filename, {type:'model/stl'})
          const transfer = new DataTransfer()
          transfer.items.add(file)
          field.files = transfer.files
          field.dispatchEvent(new Event('change', {bubbles:true}))
          return true
          """
        // Pass the filename and the bytes as data, never as executable source.
        view.callAsyncJavaScript(check, arguments: ["filename": filename, "content": data.base64EncodedString()],
                                 in: nil, in: .page) { [weak self] result in
            if case .failure = result { self?.failed = true }
            #if targetEnvironment(simulator)
            self?.checkSample()
            #endif
        }
    }

    #if targetEnvironment(simulator)
    private func checkSample() {
        guard ProcessInfo.processInfo.environment["PARTLOOM_TEST_STL"] == "1" else { return }
        let script = """
          for (let i=0;i<100;i++){
            if (document.getElementById('modelName').textContent === 'sample.stl')
              return document.getElementById('dims').textContent
            await new Promise(resolve=>setTimeout(resolve,100))
          }
          return document.body.innerText.slice(0,200)
          """
        view.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { result in
            let type = UTType(filenameExtension: "stl")?.identifier ?? "unknown"
            let value = (try? result.get() as? String) ?? "no result"
            try? (type + "\n" + value).write(to: FileManager.default.temporaryDirectory
                .appendingPathComponent("sample.txt"), atomically: true, encoding: .utf8)
        }
    }
    #endif
}
