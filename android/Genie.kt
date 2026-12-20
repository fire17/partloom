package io.akeyo.partloom.open

import android.content.Context
import computer.iroh.*
import java.io.IOException
import java.nio.ByteBuffer
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.Executors
import kotlinx.coroutines.*
import org.json.JSONObject

// Same authenticated Partloom protocol as the browser. The APK has a separate
// studio identity. Local files are never attached to a request implicitly.
class Genie(private val ctx: Context) {
    private var endpoint: Endpoint? = null
    private var conn: Connection? = null
    private var io: BiStream? = null
    private val queue = Executors.newSingleThreadExecutor()
    private val prefs = ctx.getSharedPreferences("genie", 0)
    private val alpn = "genie/partloom/1".toByteArray()
    private val peer by lazy { JSONObject(ctx.assets.open("room.json").bufferedReader().use { it.readText() }).getString("peer") }
    private suspend fun read(size: Int): ByteArray = io!!.recv().readExact(size.toUInt())
    private suspend fun exchange(meta: JSONObject, body: ByteArray? = null): ByteArray {
        val header = meta.put("length", body?.size ?: 0).toString().toByteArray()
        val tx = io!!.send()
        tx.writeAll(ByteBuffer.allocate(header.size + 4).putInt(header.size).put(header).array())
        if(body!=null) tx.writeAll(body)
        val size = ByteBuffer.wrap(read(4)).int
        require(size in 1..4096)
        val reply = JSONObject(String(read(size), Charsets.UTF_8))
        val len = reply.getInt("length")
        require(len in 0..(32*1024*1024))
        val result = ByteArray(len)
        var offset=0
        while(offset<len) {
            val chunk=read(minOf(65536,len-offset))
            chunk.copyInto(result,offset)
            offset+=chunk.size
        }
        if(reply.optString("scope")=="waiting" || reply.optBoolean("waiting")) throw IOException("Waiting for access")
        if(reply.optInt("status")!=200) throw IOException("Studio unavailable")
        return result
    }
    private suspend fun connect() {
        if(io!=null)return
        if(endpoint==null) {
            IrohAndroid.installAndroidContext(ctx)
            val secret = prefs.getString("device",null)?.let { android.util.Base64.decode(it,2) }
                ?: ByteArray(32).also { SecureRandom().nextBytes(it)
                    check(prefs.edit().putString("device",android.util.Base64.encodeToString(it,2)).commit())
                }
            endpoint=Endpoint.bind(EndpointOptions(preset=presetN0(),secretKey=secret))
        }
        val id=EndpointId.fromString(peer)
        conn=endpoint!!.connect(EndpointAddr(id,null,emptyList()),alpn)
        check(conn!!.remoteId().toBytes().contentEquals(id.toBytes()))
        io=conn!!.openBi()
        exchange(JSONObject().put("discover",true).put("label","Android · Partloom").put("push",false))
    }
    private fun drop(){
        try{conn?.close(0L,byteArrayOf())}catch(_:Exception){}
        io=null
        conn=null
    }
    fun request(path:String, text:String?=null, parent:String?=null, submission:String=UUID.randomUUID().toString(),
                kernel:String="classic",reply:(ByteArray?)->Unit) {
        queue.execute {
            val boundary="Partloom"+UUID.randomUUID().toString().replace("-","")
            val data=text?.let {
                val fields=linkedMapOf("genie" to "design","body" to it,"submission" to submission,"strategy" to "auto")
                fields["kernel"]=kernel
                if(parent!=null)fields["parent"]=parent
                (fields.entries.joinToString("") { (key,value) -> "--$boundary\r\nContent-Disposition: form-data; name=\"$key\"\r\n\r\n$value\r\n" }+"--$boundary--\r\n").toByteArray()
            }
            val meta=JSONObject().put("method", if(data==null)"GET" else "POST").put("path",path).put("pack",false)
            if(data!=null)meta.put("mime","multipart/form-data; boundary=$boundary")
            var result:ByteArray?=null
            try {
                runBlocking {
                    withTimeout(if(path.endsWith("/result")) 90000L else 16000L) {
                        connect()
                        result=exchange(meta,data)
                    }
                }
            } catch(e:Throwable){
                android.util.Log.w("Partloom","Link unavailable: "+e.javaClass.simpleName)
                drop()
            }
            reply(result)
        }
    }
    fun shutdown(){
        queue.execute{
            drop()
            try { runBlocking { withTimeout(3000L){ endpoint?.shutdown() } } }catch(_:Throwable){}
            endpoint=null
        }
        queue.shutdown()
    }
}
