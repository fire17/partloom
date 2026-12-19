package io.akeyo.partloom.open

import android.content.Context
import android.graphics.Color
import android.opengl.GLES20.*
import android.opengl.GLSurfaceView
import android.opengl.Matrix
import android.view.GestureDetector
import android.view.MotionEvent

import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10
import kotlin.math.*

class ModelView(ctx:Context):GLSurfaceView(ctx),GLSurfaceView.Renderer {
    private var program=0
    private var widthPx=1
    private var heightPx=1
    private val projection=FloatArray(16)
    private val rotation=FloatArray(16)
    private val transform=FloatArray(16)
    @Volatile var mesh:Mesh?=null
    @Volatile var color=Color.rgb(255,134,69)
    @Volatile var glass=false
    @Volatile var slices=FloatArray(16){if(it%4==3)-1f else 0f}
    var onCamera:()->Unit={}
    fun eye():FloatArray {
        val r=FloatArray(16)
        Matrix.setRotateM(r,0,-pitch,1f,0f,0f)
        Matrix.rotateM(r,0,yaw,0f,0f,1f)
        return floatArrayOf(r[2],r[6],r[10])
    }
    // Guide and shader share the same centered, orthographic camera.
    fun screen():FloatArray {
        val m=mesh?:return FloatArray(8)
        val r=FloatArray(16)
        Matrix.setRotateM(r,0,-pitch,1f,0f,0f)
        Matrix.rotateM(r,0,yaw,0f,0f,1f)
        val factor=min(width,height)*zoom/(1.44f*max(max(m.span(0),m.span(1)),m.span(2)))
        return floatArrayOf(r[0]*factor,r[4]*factor,r[8]*factor,width*(1f+panX)/2f,
            -r[1]*factor,-r[5]*factor,-r[9]*factor,height*(1f-panY)/2f)
    }
    @Volatile private var yaw=32f
    @Volatile private var pitch=65f
    @Volatile private var zoom=1f
    @Volatile private var panX=0f
    @Volatile private var panY=0f
    private var x=0f
    private var y=0f
    private var lastCount=0
    private var spread=0f
    private var multi=false
    private val taps=GestureDetector(ctx,object:GestureDetector.SimpleOnGestureListener(){
        override fun onDown(e:MotionEvent)=true
        override fun onDoubleTap(e:MotionEvent):Boolean {home();return true}
    })
    init{
        setEGLContextClientVersion(2)
        setEGLConfigChooser(8,8,8,8,16,0)
        setRenderer(this)
        renderMode=RENDERMODE_WHEN_DIRTY
        preserveEGLContextOnPause=true
        contentDescription="3D model · drag to rotate, pinch to zoom, double tap to reset"
    }
    fun home(angle:Float=32f,elevation:Float=65f){
        yaw=angle;pitch=elevation;zoom=1f;panX=0f;panY=0f;onCamera();requestRender()
    }
    override fun onTouchEvent(e:MotionEvent):Boolean {
        val n=e.pointerCount
        if(e.actionMasked==MotionEvent.ACTION_DOWN){multi=false;lastCount=0}
        if(n>1)multi=true
        if(!multi)taps.onTouchEvent(e)
        val a=if(n>1)(e.x+e.getX(1))/2f else e.x
        val b=if(n>1)(e.y+e.getY(1))/2f else e.y
        val distance=if(n>1)hypot(e.x-e.getX(1),e.y-e.getY(1)).coerceAtLeast(3f) else 0f
        if(e.actionMasked==MotionEvent.ACTION_MOVE&&lastCount==n) {
            if(n==1&&!multi){
                yaw=(yaw+(a-x)*200f/width)%360f
                pitch=(pitch+(b-y)*200f/width).coerceIn(0f,180f)
            }else if(n==2){
                val k=distance/spread
                if(zoom*k in 1e-9f..1e9f){
                    panX=(2*a/width-1)-(2*x/width-1-panX)*k
                    panY=(1-2*b/height)-(1-2*y/height-panY)*k
                    zoom*=k
                }
            }
            onCamera()
            requestRender()
        }
        x=a;y=b;spread=distance
        lastCount=if(e.actionMasked==MotionEvent.ACTION_POINTER_UP)0 else n
        return true
    }
    private fun shader(type:Int,src:String):Int {
        val shader=glCreateShader(type)
        glShaderSource(shader,src)
        glCompileShader(shader)
        val ok=IntArray(1)
        glGetShaderiv(shader,GL_COMPILE_STATUS,ok,0)
        check(ok[0]==GL_TRUE){glGetShaderInfoLog(shader)}
        return shader
    }
    override fun onSurfaceCreated(gl:GL10?,config:EGLConfig?){
        program=glCreateProgram()
        glAttachShader(program,shader(GL_VERTEX_SHADER,"""
           uniform mat4 transform;
           uniform vec3 center;
           uniform mat4 rotation;
           uniform mat4 cuts;
           attribute vec3 position;
           attribute vec3 normal;
           varying vec3 norm;
           varying mediump vec4 distances;
           void main(){
             gl_Position=transform*vec4(position-center,1.);
             norm=(rotation*vec4(normal,0.)).xyz;
             distances=vec4(position-center,1.)*cuts;
           }
        """))
        glAttachShader(program,shader(GL_FRAGMENT_SHADER,"""
           precision mediump float;
           uniform vec3 tint;
           uniform float alpha;
           varying vec3 norm;
           varying mediump vec4 distances;
           void main(){
             float d=max(max(distances.x,distances.y),max(distances.z,distances.w));
             if(d>0.)discard;
             vec3 n=normalize(norm);
             if(n.z<0.)n=-n;
             vec3 key=normalize(vec3(-.55,.76,.52));
             float diffuse=.36+.64*max(dot(n,key),0.)+.16*max(dot(n,vec3(.9,.3,.1)),0.);
             float edge=pow(1.-clamp(n.z,0.,1.),3.);
             float gloss=pow(max(0.,dot(n,normalize(key+vec3(0.,0.,1.)))),28.);
             vec3 c=tint*diffuse+vec3(.34,.25,.16)*gloss+edge*vec3(.11,.12,.14);
             if(d>-.005)c=vec3(.39,1.,.89);
             gl_FragColor=vec4(c,alpha);
           }
        """))
        glBindAttribLocation(program,0,"position")
        glBindAttribLocation(program,1,"normal")
        glLinkProgram(program)
        val ok=IntArray(1)
        glGetProgramiv(program,GL_LINK_STATUS,ok,0)
        check(ok[0]==GL_TRUE){glGetProgramInfoLog(program)}
        glClearColor(0.0863f,0.0941f,0.1137f,1f)
        glBlendFunc(GL_SRC_ALPHA,GL_ONE_MINUS_SRC_ALPHA)
    }
    override fun onSurfaceChanged(gl:GL10?,w:Int,h:Int){
        widthPx=w.coerceAtLeast(1);heightPx=h.coerceAtLeast(1)
        glViewport(0,0,w,h)
    }
    private fun u(name:String)=glGetUniformLocation(program,name)
    override fun onDrawFrame(gl:GL10?){
        glClear(GL_COLOR_BUFFER_BIT or GL_DEPTH_BUFFER_BIT)
        val m=mesh?:return
        glUseProgram(program)
        if(glass){glDisable(GL_DEPTH_TEST);glEnable(GL_BLEND)}
        else {glEnable(GL_DEPTH_TEST);glDisable(GL_BLEND)}
        val size=m.diagonal()
        val ratio=widthPx.toFloat()/heightPx
        val radius=max(max(m.span(0),m.span(1)),m.span(2))*.72f/zoom
        val rx=radius*max(1f,ratio)
        val ry=radius*max(1f,1f/ratio)
        Matrix.orthoM(projection,0,-rx,rx,-ry,ry,-size,size)
        Matrix.translateM(projection,0,panX*rx,panY*ry,0f)
        Matrix.setRotateM(rotation,0,-pitch,1f,0f,0f)
        Matrix.rotateM(rotation,0,yaw,0f,0f,1f)
        Matrix.multiplyMM(transform,0,projection,0,rotation,0)
        glUniformMatrix4fv(u("transform"),1,false,transform,0)
        glUniformMatrix4fv(u("rotation"),1,false,rotation,0)
        glUniform3f(u("center"),m.center(0),m.center(1),m.center(2))
        glUniformMatrix4fv(u("cuts"),1,false,slices,0)
        glUniform1f(u("alpha"),if(glass).26f else 1f)
        val c=color
        glUniform3f(u("tint"),Color.red(c)/255f,Color.green(c)/255f,Color.blue(c)/255f)
        val v=m.data
        v.position(0)
        glVertexAttribPointer(0,3,GL_FLOAT,false,24,v)
        v.position(3)
        glVertexAttribPointer(1,3,GL_FLOAT,false,24,v)
        glEnableVertexAttribArray(0)
        glEnableVertexAttribArray(1)
        glDrawArrays(GL_TRIANGLES,0,3*m.count)
    }
}
