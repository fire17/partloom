package io.akeyo.partloom.open

import android.graphics.*
import android.view.*
import kotlin.math.*

data class Slice(val axis:Int,val normal:FloatArray,var offset:Float=.5f,var flip:Boolean=false) {
    fun span(m:Mesh)=(abs(normal[0])*m.span(0)+abs(normal[1])*m.span(1)+abs(normal[2])*m.span(2)).coerceAtLeast(.000001f)
    fun store(m:Mesh,dest:FloatArray,k:Int){
        val sign=if(flip)-1f else 1f
        for(i in 0..2)dest[4*k+i]=normal[i]*sign/span(m)
        dest[4*k+3]=(.5f-offset)*sign
    }
}

// Only the grip consumes touches. The rest of the overlay passes gestures to the model.
class PlaneGuide(private val model:ModelView,private val moved:(Float)->Unit):View(model.context){
    private val d=resources.displayMetrics.density
    private val ink=Paint(Paint.ANTI_ALIAS_FLAG)
    private val aqua=Color.rgb(131,237,219)
    private val dash=DashPathEffect(floatArrayOf(5*d,4*d),0f)
    private var gx=0f;private var gy=0f
    private var vx=0f;private var vy=0f
    private var distance=1f
    private var x0=0f;private var y0=0f;private var at0=0f
    var slice:Slice?=null
        set(value){field=value;invalidate()}
    override fun onDraw(c:Canvas){
        val p=slice?:return
        val m=model.mesh?:return
        val mat=model.screen()
        val n=p.normal
        val shift=(p.offset-.5f)*p.span(m)
        fun project(a:FloatArray,i:Int)=mat[i]*a[0]+mat[i+1]*a[1]+mat[i+2]*a[2]
        val x=mat[3]+project(n,0)*shift;val y=mat[7]+project(n,4)*shift
        val raw=if(abs(n[2])<.95f)floatArrayOf(n[1],-n[0],0f) else floatArrayOf(0f,n[2],-n[1])
        val len=sqrt(raw.sumOf{it.toDouble()*it}).toFloat()
        val u=FloatArray(3){raw[it]/len}
        val v=FloatArray(3){i->n[(i+1)%3]*u[(i+2)%3]-n[(i+2)%3]*u[(i+1)%3]}
        fun edge(a:FloatArray)=.54f*(abs(a[0])*m.span(0)+abs(a[1])*m.span(1)+abs(a[2])*m.span(2))
        val path=Path()
        for(i in 0..3){
            val a=edge(u)*(if(i==0||i==3)-1 else 1)
            val b=edge(v)*(if(i<2)-1 else 1)
            val px=x+project(u,0)*a+project(v,0)*b;val py=y+project(u,4)*a+project(v,4)*b
            if(i==0)path.moveTo(px,py) else path.lineTo(px,py)
        }
        path.close()
        ink.style=Paint.Style.FILL;ink.color=0x1439e5cd
        c.drawPath(path,ink)
        ink.color=aqua;ink.style=Paint.Style.STROKE;ink.strokeWidth=1.2f*d;ink.pathEffect=dash
        c.drawPath(path,ink);ink.pathEffect=null
        val norm=hypot(project(n,0),project(n,4))
        distance=max(norm*p.span(m),80*d)
        if(norm*p.span(m)<4*d){
            vx=0f;vy=-1f;distance=height*.7f
        }else{vx=project(n,0)/norm;vy=project(n,4)/norm}
        val side=min(width,height)*.32f
        val pad=min(23*d,side)
        gx=(x-vy*side+vx*16*d).coerceIn(pad,width-pad)
        gy=(y+vx*side+vy*16*d).coerceIn(pad,height-pad)
        c.drawLine(x,y,gx,gy,ink)
        ink.style=Paint.Style.FILL;c.drawCircle(x,y,3*d,ink)
        ink.color=Color.rgb(16,63,60);c.drawCircle(gx,gy,19*d,ink)
        ink.color=aqua;ink.style=Paint.Style.STROKE;c.drawCircle(gx,gy,19*d,ink)
        c.save();c.translate(gx,gy);c.rotate(Math.toDegrees(atan2(vy,vx).toDouble()).toFloat())
        ink.strokeWidth=2*d
        c.drawLine(-9*d,0f,9*d,0f,ink)
        for(sign in listOf(-1f,1f))for(j in listOf(-1f,1f))c.drawLine(sign*9*d,0f,sign*5*d,j*4*d,ink)
        c.restore()
    }
    override fun onTouchEvent(e:MotionEvent):Boolean{
        when(e.actionMasked){
            MotionEvent.ACTION_DOWN->{
                val p=slice?:return false
                if(hypot(e.x-gx,e.y-gy)>25*d)return false
                x0=e.x;y0=e.y;at0=p.offset
            }
            MotionEvent.ACTION_MOVE->if(e.pointerCount==1)moved((at0+((e.x-x0)*vx+(e.y-y0)*vy)/distance).coerceIn(0f,1f))
        }
        return true
    }
}
