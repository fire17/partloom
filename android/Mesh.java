package io.akeyo.partloom.open;

import java.io.*;
import java.nio.*;
import java.nio.channels.FileChannel;
import java.util.Locale;
import java.util.zip.*;

/** Reads coordinates directly in model space. No network, shell or archive paths. */
public final class Mesh {
    public static final int MAX_FILE = 32 * 1024 * 1024;
    public static final int MAX_TRIANGLES = 500_000;
    public final FloatBuffer data;
    public final int count;
    public final boolean binary;
    public final float[] min = {Float.MAX_VALUE, Float.MAX_VALUE, Float.MAX_VALUE};
    public final float[] max = {-Float.MAX_VALUE, -Float.MAX_VALUE, -Float.MAX_VALUE};
    private int written;

    private Mesh(int triangles, boolean binary) throws IOException {
        if (triangles < 1 || triangles > MAX_TRIANGLES) throw bad();
        count = triangles;
        this.binary = binary;
        data = ByteBuffer.allocateDirect(triangles * 72).order(ByteOrder.nativeOrder()).asFloatBuffer();
    }

    static IOException bad() { return new IOException("Invalid or oversized STL"); }

    public static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[65536];
        int total = 0;
        for (int n; (n = in.read(buf)) >= 0; ) {
            total += n;
            if (total > MAX_FILE) throw new IOException("File exceeds 32 MiB");
            out.write(buf, 0, n);
        }
        if (total == 0) throw bad();
    }

    public static String[] entries(File source) throws IOException {
        java.util.List<String> names = new java.util.ArrayList<>();
        try (ZipFile zip = new ZipFile(source)) {
            if (zip.size() > 512) throw bad();
            java.util.Enumeration<? extends ZipEntry> all = zip.entries();
            while (all.hasMoreElements()) {
                ZipEntry e = all.nextElement();
                String name = e.getName();
                if (e.isDirectory() || name.startsWith("__MACOSX/") || name.length() > 512 ||
                        !name.toLowerCase(Locale.ROOT).endsWith(".stl") ||
                        e.getSize() <= 0 || e.getSize() > MAX_FILE) continue;
                if (names.contains(name)) throw bad();
                names.add(name);
            }
        }
        if (names.isEmpty()) throw bad();
        return names.toArray(new String[0]);
    }

    public static void decompress(File source, File dest, String member) throws IOException {
        try (OutputStream out = new BufferedOutputStream(new FileOutputStream(dest))) {
            if (member == null) {
                try (InputStream in = new GZIPInputStream(new FileInputStream(source))) { copy(in, out); }
            } else {
                try (ZipFile zip = new ZipFile(source)) {
                    ZipEntry entry = zip.getEntry(member);
                    if (entry == null) throw bad();
                    CRC32 crc = new CRC32();
                    try (CheckedInputStream in = new CheckedInputStream(zip.getInputStream(entry), crc)) {
                        copy(in, out);
                    }
                    if (entry.getCrc() != crc.getValue()) throw bad();
                }
            }
        }
    }

    private void triangle(float[] v) throws IOException {
        if (++written > count) throw bad();
        double ax=v[3]-v[0], ay=v[4]-v[1], az=v[5]-v[2];
        double bx=v[6]-v[0], by=v[7]-v[1], bz=v[8]-v[2];
        double x=ay*bz-az*by, y=az*bx-ax*bz, z=ax*by-ay*bx;
        double length = Math.sqrt(x*x+y*y+z*z);
        if (length == 0) length = 1;
        for (int i=0; i<9; i+=3) {
            for (int j=0; j<3; j++) {
                float a = v[i+j];
                if (!Float.isFinite(a) || Math.abs(a) > 1e7f) throw bad();
                min[j] = Math.min(min[j], a);
                max[j] = Math.max(max[j], a);
                data.put(a);
            }
            data.put((float)(x/length)).put((float)(y/length)).put((float)(z/length));
        }
    }

    public static Mesh read(File file) throws IOException {
        long size = file.length();
        if (size < 40 || size > MAX_FILE) throw bad();
        Mesh mesh;
        try (FileChannel channel=new FileInputStream(file).getChannel()) {
            ByteBuffer raw = channel.map(FileChannel.MapMode.READ_ONLY, 0, size).order(ByteOrder.LITTLE_ENDIAN);
            int n = size >= 84 ? raw.getInt(80) : -1;
            if (n > 0 && 84L + n*50L == size) {
                mesh = new Mesh(n,true);
                float[] vertices=new float[9];
                for (int i=0; i<n; i++) {
                    raw.position(96+50*i);
                    for (int j=0; j<9; j++) vertices[j]=raw.getFloat();
                    mesh.triangle(vertices);
                }
            } else {
                mesh = new Mesh(ascii(raw, null),false);
                raw.rewind();
                ascii(raw,mesh);
            }
        }
        if (mesh.written != mesh.count || mesh.diagonal() <= 0) throw bad();
        mesh.data.flip();
        return mesh;
    }

    // Two passes give a bounded allocation even for adversarial text inputs.
    private static int ascii(ByteBuffer raw, Mesh mesh) throws IOException {
        if (raw.get(0)==(byte)0xef && raw.get(1)==(byte)0xbb && raw.get(2)==(byte)0xbf) raw.position(3);
        byte[] line=new byte[2048];
        float[] v=new float[9];
        int count=0, index=0, state=0;
        while (raw.hasRemaining()) {
            int len=0;
            while (raw.hasRemaining()) {
                byte c=raw.get();
                if (c=='\n' || c=='\r') break;
                if (len==line.length || c==0) throw bad();
                line[len++]=c;
            }
            if(len==0) continue;
            java.util.StringTokenizer t=new java.util.StringTokenizer(new String(line,0,len,java.nio.charset.StandardCharsets.US_ASCII));
            if(!t.hasMoreTokens()) continue;
            String first=t.nextToken().toLowerCase(Locale.ROOT);
            if(first.equals("solid") && state==0) state=1;
            else if(first.equals("endsolid") && state==1) state=0;
            else if(first.equals("facet") && state==1) { state=2; index=0; }
            else if(first.equals("outer") && state==2 && t.hasMoreTokens() && t.nextToken().equalsIgnoreCase("loop")) state=3;
            else if(first.equals("vertex") && state==3 && index<9 && t.countTokens()==3) {
                for(int j=0;j<3;j++) {
                    String number=t.nextToken();
                    if(number.length()>48) throw bad();
                    if(mesh!=null) {
                        try {v[index]=Float.parseFloat(number);}
                        catch (NumberFormatException e) {throw bad();}
                    }
                    index++;
                }
            } else if(first.equals("endloop") && state==3 && index==9) state=4;
            else if(first.equals("endfacet") && state==4) {
                if(++count>MAX_TRIANGLES) throw bad();
                if(mesh!=null) mesh.triangle(v);
                state=1;
            } else throw bad();
        }
        if (state!=0 || count==0) throw bad();
        return count;
    }

    public float span(int i) {return max[i]-min[i];}
    public float center(int i) {return min[i]+span(i)/2f;}
    public float diagonal() {
        return (float)Math.sqrt(span(0)*span(0)+span(1)*span(1)+span(2)*span(2));
    }
}
