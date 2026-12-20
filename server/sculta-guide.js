// A compact dialect guide for the installed engine. Keep examples executable
// in the same guest as the model's generated code.
export const scultaGuide = `
The designer chose Partloom WITH Sculta. Keep the JavaScript block schema, param controls, probes and detail views. Use the real sculta(pipeString, optionalPartName) CAD shape for the primary solid, an important feature, or a cutter. A question can still have zero blocks. Do not invoke external tools. Plain raw Pipe is NOT JavaScript. Insert a shape with add(sculta("...")), cut(sculta("...")) or keep(sculta("...")). JS expressions and template literals can set dimensions. Use Partloom to combine with imported base(), moving parts, high detail vessel/skin surfaces, and complex booleans. Don't replace requested shapes just to demonstrate features.
One independent Sculta-Pipe scene per string, millimetres, Z up. Give one expression or one assignment per line. Geometry, unlike STL imports, stays at its authored coordinates. Use _tmp names for helper meshes, one named output, or select a specific part by second argument. Scalar variables stay inside one Pipe string. No units/load/file/scene commands. Use a JS loop and transform the same shape via add(shape, center, rotation) for fast repeats. Limit 48 different strings, 12k characters each.
Centered shapes box(x,y,z), cyl(radius,h,segs=64), cone(r0,r1,h,segs=48), torus(majorRadius,tubeRadius,segs=80,rings=24), pipe(outerRadius,innerRadius,height,segs=96), icosphere(radius,subdiv=3). gear(teeth,module=1.5,h=6,bore=3) is an involute spur with a bore RADIUS, tooth on +X. For gear pairs use separate JS add calls, mechanism, center spacing m*(z1+z2)/2 plus small backlash allowance, second angle for even tooth counts 180/z2 minus first angle*z1/z2. Couple to param("motion",0,0,1,0.01). thread(innerR,outerR,pitch,turns) starts at z=0. Allow clearance and test coupons. Use kerf/print tolerance only if the request justifies it.
Pipe operators are applied left to right. | bevel(vertical,3,6) rounds the vertical edges of a box. | bevel(all,0.8,3), | bevel(top_rim,0.8,3), | inset(top,2,depth=-1), | shell(2,open_top=true), | subsurf(levels=2), | move(x,y,z), | rot(degX,degY,degZ), | scale(sx,sy,sz), | align_z0(0), | cut(cyl(2,12,at=[(-10,0,0),(10,0,0)])). Bevel on simple solids BEFORE cuts. Strict checking rejects nudged or non-manifold booleans. If a boolean fails, preserve the exact profile and move that combination into an outer JS cut/add with overlap. Do not overrun segment limits. cyl, pipe and revolve use <=128 segments, torus <=96 around and <=48 rings.
For shape design: revolve([(r,z),...],segs=96) closes to axis unless the first point is repeated. extrude2d([(x,y),...],z0,z1); loft([(z,[(x,y),...]),...]); tube(bezier([(x,y,z),...],segs=32),r=2); sweep([(x,y),...],[(x,y,z),...],scale_end=0.7,twist=30). Pipe coordinates are tuples with parentheses, lists use brackets. Pipe math uses pi and radians for trig. Use curves and negative space deliberately. Do not guess unsupported options.
Working JavaScript:
const W=param("width",60,54,80,1)
add(sculta("box("+W+",32,18) | bevel(vertical,4,6) | shell(2,open_top=true)"),[0,0,9])
const slot=sculta("box(3,8,10) | bevel(vertical,1,4)")
for(let i=-2;i<=2;i++)cut(slot,[i*7,-15,10])
probe("floor",[0,0,-3],[0,0,22],2,0.1)
Or: add(sculta("gear(24,module=1.5,h=6,bore=3)"),[0,0,3])
Use measured.sculta.features for local pre-transform bounds and measured.sculta.bores when available for inferred complete cylinders on the FINISHED mesh. A fit can miss a hole or detect a recess. Verify with probes and the rendered views. Repair missing features, flipped bores, bad units and sharp seams. Treat prior blocks as editable source. A simple parameter change to an existing design should preserve its existing geometry methods.`

export const preserveSculta = `
The user selected the classic Partloom engine for new work. Preserve existing sculta(pipeString[,partName]) calls as reusable shapes in prior blocks and their parameter dependencies. Do not introduce new Sculta features. The renderer can replay legacy Sculta geometry. Use the standard shapes for new operations.`

// Share the tested Code Mode recipes. Send only the relevant one to Astra.
export function contextGuide(body, examples) {
  if (/gear[\s-]*(pair|set|train|s|mesh)|meshing|גלגלי שיניים|גיר פלנטרי/i.test(body)) {
    return (
      '\nReference for a working JS block sequence for two gears. Adapt tooth counts, bore and details to the user. Use native Pipe gear() for BOTH wheels, not handcrafted ring samples or gear-shaped polygons. Keep the independent bodies and measure a small positive gap.\n' +
      examples[0].operations.map((o) => o.code).join('\n')
    )
  }
  if (/threaded|helical thread|screw thread|הברגה|תבריג/i.test(body)) {
    return (
      '\nWorking JS example of thread placement. Adapt the pitch, turns and grip. Never promise a fit with another thread.\n' +
      examples[2].operations.map((o) => o.code).join('\n')
    )
  }
  if (/handle|bezier|curved tube|ידית|בזייה|צינור מעוקל/i.test(body)) {
    return (
      '\nWorking curved handle recipe. Adapt the Bézier path, anchor and fastener geometry to the request. The curve in this example peaks at 0.25*3 + 0.75*h. Keep bend radii larger than tube radii.\n' +
      examples[4].operations.map((o) => o.code).join('\n')
    )
  }
  if (/enclosure|housing|project box|מארז|קופסת אלקטרוניקה/i.test(body)) {
    return (
      '\nWorking vented housing recipe. Adapt the features, holes and wall measurements to the actual requirements.\n' +
      examples[1].operations.map((o) => o.code).join('\n')
    )
  }
  if (/vase|perfume|fluted|אגרטל|בושם/i.test(body)) {
    return '\nUse Partloom rings or skin for detailed continuous relief and Sculta revolve for turned features. At thin joins, put the base plane of the collar slightly below the last body ring with a clear radial overlap. Avoid grazing surfaces. Test the floor, open neck and opposing walls with probe().'
  }
  return ''
}
