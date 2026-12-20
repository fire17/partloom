package io.akeyo.partloom.open

import android.app.*
import android.content.*
import android.content.res.ColorStateList
import android.graphics.*
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.*
import android.provider.OpenableColumns
import android.text.*
import android.view.*
import android.widget.*
import java.io.*
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Executors
import java.util.zip.*
import org.json.*

class OpenSTL: Activity(){
    private val bg=Color.rgb(22,24,29)
    private val panel=Color.rgb(31,34,40)
    private val line=Color.rgb(53,57,66)
    private val muted=Color.rgb(172,180,193)
    private val white=Color.rgb(246,247,250)
    private val aqua=Color.rgb(104,225,199)
    private val accent=Color.rgb(255,142,77)
    private val he=Locale.getDefault().language in listOf("he","iw")
    private fun t(en:String,il:String)=if(he)il else en
    private val worker=Executors.newSingleThreadExecutor()
    private val main=Handler(Looper.getMainLooper())
    private lateinit var stage:ModelView
    private lateinit var viewport:FrameLayout
    private lateinit var guide:PlaneGuide
    private lateinit var promptBar:LinearLayout
    private lateinit var planeChoice:TextView
    private lateinit var flip:TextView
    private lateinit var axisChoice:TextView
    private lateinit var plus:TextView
    private val planes=mutableListOf<Slice>()
    private var selected=0
    private val axes get()=arrayOf("X","Y","Z",t("View","מבט"))
    private fun newSlice(axis:Int):Slice{
        val eye=stage.eye()
        val n=if(axis==3)eye else FloatArray(3){if(it==axis)1f else 0f}
        val other=planes.firstOrNull{p->(0..2).sumOf{p.normal[it].toDouble()*n[it]}>.99999}
        return if(other==null)Slice(axis,n,.5f,axis!=3&&eye[axis]<0f)
               else Slice(axis,n,(other.offset+(if(other.flip).2f else -.2f)).coerceIn(0f,1f),!other.flip)
    }
    private fun applyPlanes(){
        val m=stage.mesh?:return
        val open=tools.visibility==View.VISIBLE&&planes.isNotEmpty()
        val data=FloatArray(16){if(it%4==3)-1f else 0f}
        if(open){
            val p=planes[selected]
            for((i,s) in planes.withIndex())s.store(m,data,i)
            planeChoice.text=t("Plane ","מישור ")+(selected+1)
            axisChoice.text=axes[p.axis]
            mark(flip,p.flip)
            plus.isEnabled=planes.size<4
            plus.alpha=if(plus.isEnabled)1f else .4f
            depth.progress=(p.offset*10000+.5f).toInt()
            plane.text=units(p.span(m)*p.offset)+" mm"
            guide.slice=p
        }else guide.slice=null
        stage.slices=data
        stage.requestRender()
    }
    private fun inspect(on:Boolean){
        if(on&&stage.mesh==null)return
        if(on&&planes.isEmpty()){planes.add(newSlice(2));selected=0}
        tools.visibility=if(on) View.VISIBLE else View.GONE
        promptBar.visibility=if(on)View.GONE else View.VISIBLE
        mark(cutButton,on)
        if(on&&wide==true)tools.post{tools.requestRectangleOnScreen(Rect(0,0,tools.width,tools.height),true)}
        applyPlanes()
    }
    private fun positionInput(){
        val m=stage.mesh?:return
        val current=planes.getOrNull(selected)?:return
        val extent=current.span(m)
        val field=EditText(this).apply{
            inputType=InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            setText(units(current.offset*extent))
            selectAll()
        }
        val box=column().padded(22,8)
        box.add(field)
        val dlg=AlertDialog.Builder(this).setTitle(t("Distance from edge","מרחק מהקצה")+" · mm")
            .setView(box).setNegativeButton(android.R.string.cancel,null).setPositiveButton(android.R.string.ok,null).create()
        dlg.show()
        dlg.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener{
            val value=field.text.toString().replace(',','.').toFloatOrNull()
            if(value==null||value !in 0f..extent)field.error="0 – "+units(extent)+" mm"
            else{current.offset=value/extent;applyPlanes();dlg.dismiss()}
        }
    }
    private lateinit var link:Genie
    private lateinit var title:TextView
    private lateinit var detail:TextView
    private lateinit var dims:TextView
    private lateinit var status:TextView
    private lateinit var saveButton:TextView
    private lateinit var workButton:TextView
    private lateinit var progress:TextView
    private lateinit var tools:LinearLayout
    private lateinit var depth:SeekBar
    private lateinit var plane:TextView
    private lateinit var glassButton:TextView
    private lateinit var cutButton:TextView
    private lateinit var busy:ProgressBar
    private var generation=0
    private var modelFile:File?=null
    private var sourceId:String?=null
    private var remoteLabel=""
    private var saveAsZip=false
    private var saving:File?=null
    private var savingName=""
    private var resumed=false
    private var online=false
    private var checking=false
    private var catalog=JSONArray()
    private var workList:LinearLayout?=null
    private var workDialog:AlertDialog?=null
    private var following:String?=null
    private var received=0
    private var downloading=false
    private var lastArchive:File?=null
    private var names=arrayOf<String>()
    private val pending by lazy{getSharedPreferences("draft",0)}
    private fun dp(n:Int)=(resources.displayMetrics.density*n+.5f).toInt()
    private fun row()=LinearLayout(this).apply{gravity=Gravity.CENTER_VERTICAL;orientation=LinearLayout.HORIZONTAL}
    private fun column()=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
    private fun shape(color:Int,r:Int=12,edge:Int=0)=GradientDrawable().apply{
        setColor(color);cornerRadius=dp(r).toFloat()
        if(edge!=0)setStroke(dp(1),edge)
    }
    private fun label(s:String,pt:Int,c:Int=white,bold:Boolean=false)=TextView(this).apply{
        text=s;textSize=pt.toFloat();setTextColor(c)
        typeface=Typeface.create(if(bold)"sans-serif-medium" else "sans-serif",Typeface.NORMAL)
        gravity=Gravity.CENTER_VERTICAL
        isSingleLine=true;ellipsize=TextUtils.TruncateAt.END
        includeFontPadding=false
    }
    private fun button(s:String,primary:Boolean=false,action:()->Unit)=label(s,14,if(primary) bg else white,true).apply{
        background=shape(if(primary)accent else panel,12,if(primary)0 else line)
        gravity=Gravity.CENTER;isFocusable=true;isClickable=true
        setOnClickListener{action()}
    }
    private fun LinearLayout.add(v:View,w:Int=-1,h:Int=-2,weight:Float=0f,gap:Int=0){
        val l=LinearLayout.LayoutParams(if(w>0)dp(w) else w,if(h>0)dp(h) else h,weight)
        if(orientation==LinearLayout.HORIZONTAL)l.marginStart=dp(gap) else l.topMargin=dp(gap)
        addView(v,l)
    }
    private fun LinearLayout.padded(l:Int=16,v:Int=0)=apply{setPadding(dp(l),dp(v),dp(l),dp(v))}
    private fun notice(text:String){Toast.makeText(this,text,Toast.LENGTH_LONG).show()}
    private fun units(x:Float)=String.format(Locale.US,"%.2f",x).trimEnd('0').trimEnd('.')
    private fun mark(b:TextView,on:Boolean){
        b.background=shape(if(on)Color.rgb(26,61,62) else panel,12,if(on)aqua else line)
        b.setTextColor(if(on)aqua else white)
    }
    private lateinit var layout:LinearLayout
    private lateinit var controls:List<Pair<View,LinearLayout.LayoutParams>>
    private var wide:Boolean?=null
    private lateinit var topBar:LinearLayout
    private lateinit var modelInfo:LinearLayout
    private lateinit var measurements:LinearLayout
    override fun onConfigurationChanged(config:android.content.res.Configuration) {
        super.onConfigurationChanged(config)
        reflow(config)
    }
    private fun reflow(config:android.content.res.Configuration) {
        val horizontal=config.orientation==android.content.res.Configuration.ORIENTATION_LANDSCAPE
        if(wide==horizontal)return
        wide=horizontal
        for((v,_) in controls)(v.parent as? ViewGroup)?.removeView(v)
        layout.removeAllViews()
        if(horizontal){
            layout.orientation=LinearLayout.HORIZONTAL
            layout.add(viewport,0,-1,1f)
            val panel=column()
            for((v,params) in controls) if(v!==viewport){
                val compact=LinearLayout.LayoutParams(params)
                if(v===topBar)compact.height=dp(46)
                if(v===modelInfo)compact.topMargin=0
                if(v===measurements)compact.height=dp(44)
                panel.addView(v,compact)
            }
            layout.add(ScrollView(this).apply{addView(panel)},minOf(380,config.screenWidthDp/2),-1)
        }else{
            layout.orientation=LinearLayout.VERTICAL
            for((v,params) in controls)layout.addView(v,params)
        }
    }
    private fun createUi(){
        val root=column().apply{
            setBackgroundColor(bg)
            layoutDirection=if(he)View.LAYOUT_DIRECTION_RTL else View.LAYOUT_DIRECTION_LTR
            setOnApplyWindowInsetsListener { v,i->
                if(Build.VERSION.SDK_INT>=30){
                    val pad=i.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                    v.setPadding(pad.left,pad.top,pad.right,pad.bottom)
                }else v.setPadding(i.systemWindowInsetLeft,i.systemWindowInsetTop,i.systemWindowInsetRight,i.systemWindowInsetBottom)
                i
            }
        }
        val header=row().padded()
        topBar=header
        val logo=ImageView(this).apply{setImageDrawable(applicationInfo.loadIcon(packageManager))}
        header.add(logo,32,32)
        header.add(label("Partloom",21,white,true),0,40,1f,9)
        status=label("●  Genie",13,muted,true).apply{setOnClickListener{showWork()}}
        header.add(status,-2,40)
        val open=button(t("＋  Open","＋  פתיחה"),true){pick()}
        header.add(open,92,40,0f,14)
        root.add(header,-1,58)
        root.add(View(this).apply{setBackgroundColor(line)},-1,1)
        val info=column().padded(20)
        modelInfo=info
        title=label("Partloom STL",21,white,true)
        detail=label("",13,muted)
        info.add(title,-1,30)
        info.add(detail,-1,22)
        title.setOnClickListener{if(names.size>1)chooseEntry()}
        root.add(info,-1,54,0f,6)
        busy=ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal).apply{
            isIndeterminate=true;indeterminateTintList=ColorStateList.valueOf(accent);visibility=View.INVISIBLE}
        root.add(busy,-1,4)
        stage=ModelView(this)
        guide=PlaneGuide(stage){value->
            planes.getOrNull(selected)?.let{it.offset=value;applyPlanes()}
        }
        stage.onCamera={guide.invalidate()}
        viewport=FrameLayout(this).apply{
            addView(stage,FrameLayout.LayoutParams(-1,-1))
            addView(guide,FrameLayout.LayoutParams(-1,-1))
        }
        root.add(viewport,-1,0,1f)
        val display=row().padded()
        val fit=button(t("Fit","איפוס")){stage.home()}
        val top=button(t("Top","על")){stage.home(0f,0f)}
        val front=button(t("Front","חזית")){stage.home(0f,90f)}
        val side=button(t("Side","צד")){stage.home(90f,90f)}
        val color=button("●"){palette()}
        color.setTextColor(accent);color.textSize=23f;color.contentDescription=t("Model color","צבע הדגם")
        display.add(fit,0,40,1f)
        for(b in listOf(top,front,side))display.add(b,0,40,1f,7)
        display.add(color,42,40,0f,7)
        root.add(display,-1,44)
        val stats=row().padded(18)
        measurements=stats
        dims=label("",16,white,true).apply{textDirection=View.TEXT_DIRECTION_LTR}
        saveButton=button(t("Save","שמירה")){exportOptions()}
        stats.add(dims,0,44,1f)
        stats.add(saveButton,74,40,0f,8)
        root.add(stats,-1,58)
        val rail=row().padded()
        glassButton=button(t("X-ray","שקיפות")){
            stage.glass=!stage.glass
            mark(glassButton,stage.glass)
            stage.requestRender()
        }
        cutButton=button(t("Section","חתך")){inspect(tools.visibility!=View.VISIBLE)}
        workButton=button(t("Work","עבודות")){showWork()}
        rail.add(glassButton,0,44,1f)
        rail.add(cutButton,0,44,1f,8)
        rail.add(workButton,0,44,1.2f,8)
        root.add(rail,-1,46)
        tools=column().padded(12,4)
        val actions=row()
        planeChoice=button(t("Plane 1","מישור 1")){
            val opts=planes.mapIndexed{i,s->t("Plane ","מישור ")+(i+1)+" · "+axes[s.axis]+" · "+units(s.offset*s.span(stage.mesh!!))+" mm"}.toTypedArray()
            AlertDialog.Builder(this).setTitle(t("Planes","מישורי חתך")).setItems(opts){_,i->selected=i;applyPlanes()}.show()
        }
        actions.add(planeChoice,0,40,1.4f)
        plus=button("+"){
            if(planes.size<4){
                val axis=listOf(2,0,1).firstOrNull{a->planes.none{it.axis==a}}?:3
                planes.add(newSlice(axis));selected=planes.lastIndex;applyPlanes()
            }
        }.apply{contentDescription=t("Add plane","הוספת מישור");textSize=22f}
        actions.add(plus,40,40,0f,5)
        axisChoice=button("Z"){
            AlertDialog.Builder(this).setTitle(t("Plane normal","כיוון המישור")).setItems(axes){_,i->
                if(i!=planes[selected].axis||i==3){
                    planes.removeAt(selected)
                    planes.add(selected,newSlice(i))
                    applyPlanes()
                }
            }.show()
        }.apply{contentDescription=t("Plane normal","כיוון המישור")}
        actions.add(axisChoice,0,40,1f,5)
        flip=button(t("Flip","היפוך")){
            val p=planes[selected];p.flip=!p.flip;applyPlanes()
        }
        actions.add(flip,0,40,1f,5)
        actions.add(button(t("Remove","מחיקה")){
            planes.removeAt(selected);selected=(selected-1).coerceAtLeast(0)
            inspect(planes.isNotEmpty())
        },0,40,1.4f,5)
        tools.add(actions,-1,42)
        val position=row()
        plane=button("0 mm"){positionInput()}.apply{setTextColor(aqua);textDirection=View.TEXT_DIRECTION_LTR}
        depth=SeekBar(this).apply{
            max=10000;thumbTintList=ColorStateList.valueOf(aqua);progressTintList=ColorStateList.valueOf(aqua)
            contentDescription=t("Plane position","מיקום המישור")
            setOnSeekBarChangeListener(object:SeekBar.OnSeekBarChangeListener{
                override fun onProgressChanged(s:SeekBar,v:Int,user:Boolean){
                    if(user) {planes[selected].offset=v/10000f;applyPlanes()}
                }
                override fun onStartTrackingTouch(s:SeekBar){}
                override fun onStopTrackingTouch(s:SeekBar){}
            })
        }
        position.add(plane,92,38);position.add(depth,0,42,1f,6)
        tools.add(position,-1,44)
        tools.visibility=View.GONE
        root.add(tools,-1,96)
        val foot=row().padded()
        promptBar=foot
        progress=label(t("✦   Ask Genie to design…","✦   בקשת עיצוב מ־Genie…"),15,muted).apply{
            setPadding(dp(15),0,dp(15),0)
            background=shape(panel,23,line)
            setOnClickListener{if(following!=null)showWork() else compose()}
        }
        foot.add(progress,0,46,1f)
        foot.add(button("＋",true){compose()}.apply{textSize=23f;contentDescription=t("New design","עבודה חדשה")},46,46,0f,8)
        root.add(foot,-1,96)
        layout=root
        controls=(0 until root.childCount).map{val v=root.getChildAt(it);v to (v.layoutParams as LinearLayout.LayoutParams)}
        reflow(resources.configuration)
        setContentView(root)
        if(Build.VERSION.SDK_INT>=30) window.setDecorFitsSystemWindows(false)
        root.requestApplyInsets()
    }
    private fun palette(){
        val colors=intArrayOf(accent,0xffe8e5db.toInt(),0xffa59aff.toInt(),0xff64c8ff.toInt(),aqua,0xfffd78a7.toInt())
        val names=if(he)arrayOf("נחושת","שנהב","סגול","כחול","ירוק","ורוד") else arrayOf("Copper","Ivory","Lilac","Sky","Mint","Rose")
        AlertDialog.Builder(this).setTitle(t("Model color","צבע הדגם")).setItems(names){_,i->
            stage.color=colors[i];stage.requestRender()
        }.show()
    }
    override fun onCreate(saved:Bundle?){
        super.onCreate(saved)
        createUi()
        link=Genie(applicationContext)
        incoming(intent)
    }
    override fun onNewIntent(i:Intent){super.onNewIntent(i);setIntent(i);incoming(i)}
    private fun incoming(i:Intent){
        val uri:Uri?=try{
            when(i.action){
                Intent.ACTION_SEND -> (i.getParcelableExtra<Uri>(Intent.EXTRA_STREAM) ?: i.clipData?.takeIf{it.itemCount>0}?.getItemAt(0)?.uri)
                Intent.ACTION_VIEW -> i.data
                else->null
            }
        }catch(_:RuntimeException){null}
        if(i.action==Intent.ACTION_VIEW || i.action==Intent.ACTION_SEND)openUri(uri)
        else{
            val existing=File(filesDir,"recent.stl")
            if(existing.isFile)load(pending.getString("recent","Recent STL")!!,existing,pending.getString("sourceId",null))
            else importBytes("Spiral vase.stl"){assets.open("sample.stl")}
        }
    }
    private fun pick(){
        val values=mutableListOf(t("Browse files   ·   STL, ZIP, GZ","עיון בקבצים   ·   STL, ZIP, GZ"),t("Studio work","עבודות בסדנה"))
        if(names.size>1)values.add(t("Other models in this ZIP","דגמים נוספים בארכיון"))
        AlertDialog.Builder(this).setTitle(t("Open model","פתיחת דגם")).setItems(values.toTypedArray()){_,which->
            when(which){
                0->startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),10)
                1->showWork()
                2->chooseEntry()
            }
        }.show()
    }
    private fun openUri(uri:Uri?){
        if(uri?.scheme!="content" || uri.authority.isNullOrBlank()){failed();return}
        importBytes(null,uri=uri){contentResolver.openInputStream(uri)?:throw IOException()}
    }
    private fun failed(){
        busy.visibility=View.INVISIBLE
        if(stage.mesh==null) {title.text=t("Unable to open model","לא ניתן לפתוח את הדגם");detail.text="STL  /  ZIP  /  GZ"}
        notice(t("Choose a readable STL, ZIP or GZ. Limit 32 MiB and 500,000 triangles.","בחרו STL, ZIP או GZ תקין. עד 32 מ״ב ו־500,000 משולשים."))
    }
    private fun filename(uri:Uri):String {
        return runCatching {
            contentResolver.query(uri,arrayOf(OpenableColumns.DISPLAY_NAME),null,null,null)?.use {if(it.moveToFirst())it.getString(0) else null}
        }.getOrNull()?:uri.lastPathSegment?:"Model.stl"
    }
    private fun clean(s:String)=s.substringAfterLast('/').substringAfterLast('\\').filterNot{it.isISOControl()}.take(128).ifBlank{"Model.stl"}
    private fun importBytes(label:String?,uri:Uri?=null,owner:String?=null,preview:Boolean=false,stream:()->InputStream){
        val ticket=++generation
        if(owner==null)detach()
        busy.visibility=View.VISIBLE
        worker.execute{
            val file=File.createTempFile("incoming-",".bin",cacheDir)
            try{
                val name=clean(label?:filename(uri!!))
                stream().use{src->file.outputStream().use{Mesh.copy(src,it)}}
                val magic=file.inputStream().use{(it.read() shl 8) or it.read()}
                if(magic==0x504b){
                    val entries=Mesh.entries(file)
                    main.post {
                        if(ticket!=generation){file.delete();return@post}
                        lastArchive?.delete();lastArchive=file;names=entries
                        busy.visibility=View.INVISIBLE
                        if(entries.size>1)chooseEntry() else unpack(entries[0])
                    }
                    return@execute
                }
                val input=if(magic==0x1f8b){
                    val raw=File.createTempFile("raw-",".stl",cacheDir)
                    try{ Mesh.decompress(file,raw,null) }catch(e:Exception){raw.delete();throw e}
                    file.delete()
                    raw
                }else file
                main.post{
                    if(ticket!=generation){input.delete();return@post}
                    lastArchive?.delete();lastArchive=null;names=emptyArray()
                    load(name.replace(Regex("(?i)\\.gz$"),""),input,owner,preview)
                }
            }catch(_:Exception){file.delete();main.post{if(ticket==generation)failed()}}
        }
    }
    private fun chooseEntry(){
        AlertDialog.Builder(this).setTitle(t("Choose a model","בחירת דגם")).setItems(names){_,idx->unpack(names[idx])}.show()
    }
    private fun unpack(entry:String){
        val archive=lastArchive?:return
        detach()
        val ticket=++generation
        busy.visibility=View.VISIBLE
        worker.execute{
            val file=File.createTempFile("member-",".stl",cacheDir)
            try{
                Mesh.decompress(archive,file,entry)
                main.post{if(ticket==generation)load(clean(entry),file) else file.delete()}
            }catch(_:Exception){file.delete();main.post{if(ticket==generation)failed()}}
        }
    }
    private fun load(label:String,file:File,owner:String?=null,preview:Boolean=false){
        val ticket=++generation
        busy.visibility=View.VISIBLE
        worker.execute{
            val recent=File(filesDir,"recent.stl")
            try{
                val m=Mesh.read(file)
                main.post{
                    if(ticket!=generation){if(file!=recent)file.delete();return@post}
                    busy.visibility=View.INVISIBLE
                    val previous=modelFile
                    val stored=if(!preview && file!=recent && file.renameTo(recent)) recent else file
                    if(stored==recent)pending.edit().putString("recent",label).putString("sourceId",owner).apply()
                    modelFile=stored
                    if(previous!=recent && previous!=stored && previous!=saving)previous?.delete()
                    sourceId=if(preview)null else owner
                    title.text=label
                    val format=if(m.binary)"Binary STL" else "ASCII STL"
                    val extra=if(names.size>1)"  ·  ZIP × "+names.size else ""
                    detail.text=format+"   ·   "+String.format(Locale.US,"%,d",m.count)+(if(m.count==1)t(" triangle"," משולש") else t(" triangles"," משולשים"))+extra
                    dims.text=(0..2).joinToString(" × "){units(m.span(it))}+" mm"
                    val reset=stage.mesh==null||owner==null||received<2
                    stage.mesh=m
                    if(reset){stage.home();planes.clear();selected=0;inspect(false)}
                    else applyPlanes()
                    stage.requestRender()
                    saveButton.isEnabled=!preview
                }
            }catch(_:Exception){
                if(file!=recent || stage.mesh==null)file.delete()
                main.post{if(ticket==generation)failed()}
            }
        }
    }
    private fun exportOptions(){
        val file=modelFile?:return
        val options=mutableListOf(t("Save STL","שמירת STL"),t("Save compressed ZIP","שמירת ZIP דחוס"))
        if(names.size>1)options.add(t("Choose another model in ZIP","בחירת דגם נוסף מהארכיון"))
        AlertDialog.Builder(this).setTitle(t("Export original geometry","ייצוא הגאומטריה המקורית")).setItems(options.toTypedArray()){_,i->
            if(i==2)chooseEntry() else{
                saveAsZip=i==1
                val base=clean(title.text.toString()).replace(Regex("(?i)\\.stl$"),"")
                savingName="$base.stl";saving=file
                startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(if(saveAsZip)"application/zip" else "model/stl")
                    .putExtra(Intent.EXTRA_TITLE,if(saveAsZip)"$base.zip" else savingName),11)
            }
        }.show()
    }
    override fun onActivityResult(request:Int,result:Int,data:Intent?){
        super.onActivityResult(request,result,data)
        val uri=data?.data?:return
        if(result!=RESULT_OK)return
        if(request==10)openUri(uri)
        else if(request==11 && uri.scheme=="content"){
            val from=saving?:return
            val compress=saveAsZip
            val entry=savingName
            worker.execute{
                try{
                    (contentResolver.openOutputStream(uri,"wt")?:throw IOException()).use{dest->
                        from.inputStream().use{src->
                            if(compress) ZipOutputStream(dest).use {zip->
                                zip.putNextEntry(ZipEntry(entry));src.copyTo(zip);zip.closeEntry()
                            }else src.copyTo(dest)
                        }
                    }
                    main.post{notice(t("File saved","הקובץ נשמר"))}
                }catch(_:Exception){main.post{notice(t("Could not save file","שמירת הקובץ נכשלה"))}}
            }
        }
    }
    private val poll=Runnable{refresh()}
    private fun later(delay:Long){
        main.removeCallbacks(poll)
        if(resumed)main.postDelayed(poll,delay)
    }
    private val done=setOf("answered","draft","ready","sourced","error","stopped","interrupted")
    private fun designs():List<JSONObject> = (0 until catalog.length()).mapNotNull{catalog.optJSONObject(it)}
        .filter{it.optJSONObject("task")?.optString("mode")=="design"}
    private fun step(m:JSONObject)=m.getJSONObject("task").getJSONObject("progress")
    private fun active(m:JSONObject)=step(m).optString("stage") !in done
    private fun text(m:JSONObject):String{
        val p=step(m)
        return if(m.optInt("hasFile")==1)p.optString("label") else m.optString("body").ifBlank{p.optString("label")}
    }
    private fun refresh(){
        if(checking||!resumed)return
        checking=true
        link.request("state"){bytes->
            val result=runCatching{JSONObject(String(bytes!!,Charsets.UTF_8)).getJSONArray("messages")}.getOrNull()
            main.post{
                checking=false
                if(isDestroyed)return@post
                online=result!=null
                status.text=if(online)"●  Genie" else t("○  Offline","○  מנותק")
                status.setTextColor(if(online)aqua else muted)
                if(result!=null)catalog=result
                val list=designs()
                val n=list.count(::active)
                workButton.text=t("Work","עבודות")+(if(n>0)"  ·  $n" else "")
                drawWork()
                val selected=list.find{it.optString("id")==following}
                if(selected!=null&&online)watch(selected)
                later(if(!online)5000 else if(following!=null)1700 else if(n>0||workDialog!=null)3600 else 9500)
            }
        }
    }
    private fun detach(){
        following=null;received=0
        progress.text=t("✦   Ask Genie to design…","✦   בקשת עיצוב מ־Genie…")
    }
    private fun watch(m:JSONObject){
        if(downloading)return
        val id=m.getString("id")
        val p=step(m)
        val hasFile=m.optInt("hasFile")==1
        val frame=m.getJSONObject("task").optInt("frame")
        val total=p.optInt("total")
        val pc=if(total>0)"  ·  "+(100L*p.optInt("done")/total)+"%" else ""
        progress.text="✦  "+p.optString("label")+pc
        if(!hasFile&&!active(m)){
            detach()
            AlertDialog.Builder(this).setTitle(text(m)).setMessage(m.optString("reply").ifBlank{p.optString("label")})
                .setPositiveButton(android.R.string.ok,null).show()
            return
        }
        if(!hasFile && frame<=received)return
        downloading=true
        remoteLabel=text(m)
        val ticket=generation
        val path="messages/$id/"+if(hasFile)"result" else "preview"
        link.request(path){data->main.post{
            downloading=false
            if(isDestroyed || following!=id || ticket!=generation)return@post
            if(data==null){later(1800);return@post}
            received=frame
            if(hasFile)detach()
            importBytes(remoteLabel,owner=id,preview=!hasFile){ByteArrayInputStream(data)}
        }}
    }
    private fun showWork(){
        if(workDialog!=null)return
        val list=column().padded(14,8)
        workList=list
        val dialog=AlertDialog.Builder(this).setTitle(t("Studio work","עבודות בסדנה"))
            .setView(ScrollView(this).apply{addView(list)})
            .setPositiveButton(t("＋ New","＋ עבודה חדשה")){_,_->compose()}
            .setNegativeButton(android.R.string.cancel,null).create()
        workDialog=dialog
        dialog.setOnDismissListener{workList=null;workDialog=null}
        drawWork();dialog.show();later(0)
    }
    private fun drawWork(){
        val list=workList?:return
        list.removeAllViews()
        val jobs=designs()
        if(!online||jobs.isEmpty())list.add(label(if(online)t("No designs yet","אין עבודות עדיין") else t("Reconnecting to the workshop…","מתחבר מחדש לסדנה…"),14,muted),-1,48)
        val prior=jobs.map{val task=it.getJSONObject("task");task.optString("prior",task.optString("parent"))}.toSet()
        for(m in jobs.filter{active(it)||!prior.contains(it.getString("id"))}.sortedBy{!active(it)}){
            val item=column().padded(14,10)
            val id=m.getString("id")
            val p=step(m)
            item.background=shape(panel,10,if(id==following||id==sourceId)aqua else line)
            item.add(label(text(m),16,white,true),-1,26)
            val subtitle=if(active(m)) "●  "+p.optString("label") else
                if(m.optInt("hasFile")==1) "STL   ·   "+m.getJSONObject("task").optInt("revision").let{"v$it"}+"   ·   "+m.optString("body")
                else m.optString("reply").ifBlank{p.optString("label")}
            val engine=if(p.optJSONObject("metrics")?.has("sculta")==true || active(m) && p.optString("kernel")=="sculta")"Sculta   ·   " else ""
            item.add(label(engine+subtitle,13,if(active(m))aqua else muted),-1,23)
            item.setOnClickListener{
                workDialog?.dismiss()
                if(!online){notice(t("Genie Link is offline","Genie Link מנותק"));return@setOnClickListener}
                generation++
                busy.visibility=View.INVISIBLE
                received=0;following=id
                watch(m)
                later(1000)
            }
            list.add(item,-1,-2,0f,8)
        }
    }
    private fun compose(){
        val box=column().padded(20,6)
        val input=EditText(this).apply{
            hint=t("Describe what to build…","מה תרצו לבנות?")
            minLines=2;maxLines=6
            inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
            filters=arrayOf(InputFilter.LengthFilter(2500))
            setText(pending.getString("idea",""))
        }
        box.add(input)
        val parent=sourceId
        val edit=CheckBox(this).apply{
            text=t("Continue this design","המשך עריכת הדגם הפתוח")
            visibility=if(parent!=null)View.VISIBLE else View.GONE
        }
        box.add(edit)
        val enhanced=CheckBox(this).apply{
            text=t("With Sculta","עם Sculta")
            isChecked=pending.getBoolean("sculta",false)
        }
        val previous=designs().firstOrNull{it.optString("id")==parent}?.let{step(it).optString("kernel")}
        edit.setOnCheckedChangeListener{_,checked->
            enhanced.isChecked=if(checked && !previous.isNullOrEmpty()) previous=="sculta" else pending.getBoolean("sculta",false)
        }
        box.add(enhanced)
        box.add(label(t("Only your prompt is sent to the workshop.","רק הטקסט יישלח לסדנה."),13,muted),-1,40)
        val dlg=AlertDialog.Builder(this).setTitle(t("New design","עבודה חדשה")).setView(box)
            .setNegativeButton(android.R.string.cancel,null).setPositiveButton(t("Send","שליחה"),null).create()
        dlg.setOnDismissListener{pending.edit().putString("idea",input.text.toString()).putBoolean("sculta",enhanced.isChecked).apply()}
        dlg.show()
        dlg.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener{
            val body=input.text.toString().trim()
            if(body.isEmpty())return@setOnClickListener
            val base=if(edit.isChecked)parent else null
            val kernel=if(enhanced.isChecked)"sculta" else "classic"
            val key=body+"|"+base+if(enhanced.isChecked)"|sculta" else ""
            val submission=if(key==pending.getString("retry",null))pending.getString("submission",null) else null
            val token=submission?:UUID.randomUUID().toString()
            pending.edit().putString("retry",key).putString("submission",token).apply()
            dlg.dismiss()
            val ticket=++generation
            detach();busy.visibility=View.INVISIBLE
            progress.text=t("Sending request…","שולח בקשה…")
            link.request("messages",body,base,token,kernel){response->
                val id=runCatching{JSONObject(String(response!!,Charsets.UTF_8)).getString("id")}.getOrNull()
                main.post{
                    if(isDestroyed)return@post
                    if(id!=null && pending.getString("submission",null)==token)
                        pending.edit().remove("retry").remove("submission").remove("idea").apply()
                    if(ticket!=generation)return@post
                    if(id==null){detach();notice(t("No receipt. Your draft was saved. Retry when connected.","לא התקבל אישור. הטיוטה נשמרה לניסיון נוסף."))}
                    else {following=id;progress.text=body;later(0)}
                }
            }
        }
    }
    override fun onResume(){super.onResume();stage.onResume();resumed=true;later(0)}
    override fun onPause(){resumed=false;main.removeCallbacks(poll);stage.onPause();super.onPause()}
    override fun onDestroy(){
        generation++
        main.removeCallbacksAndMessages(null)
        lastArchive?.delete()
        worker.shutdown()
        link.shutdown()
        super.onDestroy()
    }
}
