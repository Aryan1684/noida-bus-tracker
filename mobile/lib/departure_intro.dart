import 'transit_loader.dart';
import 'package:flutter/material.dart';

const _navy = Color(0xff192342);
const _mint = Color(0xff72f2bd);
const _coral = Color(0xffff785d);
const _cream = Color(0xfffffbed);

double _phase(double t, double start, double end, [Curve curve = Curves.easeOutCubic]) =>
    curve.transform(((t - start) / (end - start)).clamp(0.0, 1.0));

class DepartureIntro extends StatefulWidget {
  final Widget child;
  final bool ready,quick;
  const DepartureIntro({super.key, required this.child, this.ready=true,this.quick=false});
  @override
  State<DepartureIntro> createState() => _DepartureIntroState();
}

class _DepartureIntroState extends State<DepartureIntro> with SingleTickerProviderStateMixin {
  late final AnimationController clock = AnimationController(
    vsync: this, duration: Duration(milliseconds: widget.quick?300:3000),
  );
  bool started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context)) {
      clock.value = 1;
    } else if (!started && !clock.isCompleted) {
      started = true;
      clock.forward();
    }
  }

  @override
  void dispose() { clock.dispose(); super.dispose(); }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
    animation: clock,
    child: widget.child,
    builder: (context, home) {
      final t = clock.value;
      return Stack(fit: StackFit.expand, children: [
        // Mount immediately so cached preferences, routes and version checks overlap the intro.
        if(widget.ready)Offstage(offstage:t<.77,child:IgnorePointer(ignoring:t<1,child:KeyedSubtree(key:const ValueKey('tracker'),child:home!))),
        if(t>=1 && !widget.ready) const ColoredBox(color:_navy,child:Center(child:Column(mainAxisSize:MainAxisSize.min,children:[TransitLoader(label:'Loading',compact:true),SizedBox(height:16),Text('Restoring preferences…',style:TextStyle(color:_cream,decoration:TextDecoration.none,fontSize:16))]))),
        if (t < 1) ClipPath(
          clipper: _DepartureWipe(_phase(t, .80, 1, Curves.easeInOutCubic)),
          child: ColoredBox(color: _navy, child: Stack(fit: StackFit.expand, children: [
            RepaintBoundary(child: CustomPaint(painter: _Assembly(t))),
            Center(child: FractionalTranslation(translation: const Offset(0, 2.45),
              child: Opacity(opacity: _phase(t,.40,.69),
                child: Transform.translate(offset: Offset(0,10*(1-_phase(t,.40,.69))),
                  child: const Text('Noida Bus Tracker', textScaler: TextScaler.noScaling,
                    style: TextStyle(decoration: TextDecoration.none,fontFamily:'Roboto',fontSize:25,
                      fontWeight:FontWeight.w800,letterSpacing:-.8,color:_cream)))))),
          ])),
        ),
      ]);
    },
  );
}

// The trailing edge follows the rake of the windscreen.
class _DepartureWipe extends CustomClipper<Path> {
  final double t;
  const _DepartureWipe(this.t);
  @override
  Path getClip(Size s) {
    final x = s.width - (s.width + s.height*.24)*t;
    return Path()..moveTo(0,0)..lineTo(x+s.height*.24,0)..lineTo(x,s.height)..lineTo(0,s.height)..close();
  }
  @override
  bool shouldReclip(_DepartureWipe old) => old.t != t;
}

class _Assembly extends CustomPainter {
  final double t;
  const _Assembly(this.t);

  static Path polygon(List<Offset> vertices) => Path()..addPolygon(vertices,true);
  // The chassis, glazing, roof and axles follow the launcher SVG's 128-unit grid.
  static final chassis = Path()..moveTo(18,83)..lineTo(32,44)..quadraticBezierTo(34,37,42,37)
    ..lineTo(95,37)..quadraticBezierTo(104,37,106,46)..lineTo(112,72)
    ..quadraticBezierTo(114,82,107,88)..lineTo(101,92)..lineTo(21,92)..quadraticBezierTo(15,92,18,83)..close();
  static final panes = [polygon(const [Offset(32,71),Offset(40,48),Offset(50,48),Offset(61,63),
    Offset(67,48),Offset(77,48),Offset(68,74),Offset(57,74),Offset(46,59),Offset(41,74),Offset(31,74)]),
    polygon(const [Offset(84,48),Offset(95,48),Offset(100,67),Offset(78,67)])];
  static final lamp = polygon(const [Offset(98,74),Offset(106,74),Offset(104,80),Offset(96,80)]);
  static final roof = polygon(const [Offset(38,33),Offset(46,23),Offset(88,23),Offset(80,33)]);

  @override
  void paint(Canvas canvas, Size size) {
    final scale = (size.shortestSide / 285).clamp(.8,1.55);
    canvas.translate(size.width/2, size.height/2-20);
    canvas.scale(scale.toDouble());
    canvas.translate(-64,-64);
    final orbit = 1-_phase(t,.08,.78,Curves.easeInOutCubic);
    final projection = Matrix4.identity()
      ..setEntry(3,2,.0026)
      ..translateByDouble(64.0,68.0,0,1)
      ..rotateY(-.86*orbit)
      ..rotateX(.32*orbit)
      ..translateByDouble(-64.0,-68.0,0,1);
    canvas.transform(projection.storage);
    final span = size.width / scale / 2 + 90;
    final glide = _phase(t,0,.46,Curves.easeInOutCubic);
    final paint = Paint()..strokeCap=StrokeCap.round;
    for (final left in [true,false]) {
      final axle = left ? 36.0 : 91.0;
      final bend = left ? 30.0 : -28.0;
      final tail = Offset(left ? 64-span : 64+span,91+bend);
      final track = Path()..moveTo(tail.dx,tail.dy)..lineTo(axle+(left?-92:92),tail.dy)
        ..lineTo(axle+(left?-60:60),91)..lineTo(axle,91);
      final metric = track.computeMetrics().first;
      final head = metric.getTangentForOffset(metric.length*glide)!.position;
      paint..style=PaintingStyle.stroke..strokeWidth=1.25
        ..color=(left?_mint:_coral).withValues(alpha:.48*(1-_phase(t,.36,.68)));
      canvas.drawPath(track,paint);
      paint.style=PaintingStyle.fill;
      canvas.drawCircle(head,12,paint..color=_navy);
      canvas.drawCircle(head,6,paint..color=_cream);
    }
    final dock = _phase(t,.15,.60,Curves.easeOutBack);
    canvas.save();
    canvas.translate(0,-55*(1-dock));
    final bodyAlpha = _phase(t,.15,.38);
    // Offset slices form the flank while the camera swings to the launcher view.
    for (var layer=7; layer>0; layer--) {
      canvas.save();
      canvas.translate(layer*orbit*1.6,layer*orbit*.85);
      canvas.drawPath(chassis,paint..color=const Color(0xff307269).withValues(alpha:bodyAlpha));
      canvas.restore();
    }
    canvas.drawPath(chassis,paint..color=_mint.withValues(alpha:bodyAlpha));
    for(final pane in panes){canvas.drawPath(pane,paint..color=_navy);}
    canvas.drawPath(lamp,paint..color=_cream.withValues(alpha:bodyAlpha));
    canvas.restore();
    if(glide==1){
      for(final x in [36.0,91.0]){
        canvas.drawCircle(Offset(x,91),12,paint..color=_navy);
        canvas.drawCircle(Offset(x,91),6,paint..color=_cream);
      }
    }
    final snap = _phase(t,.32,.67,Curves.easeOutBack);
    canvas.translate(52*(1-snap),-42*(1-snap));
    canvas.drawPath(roof,paint..color=_coral.withValues(alpha:_phase(t,.32,.45)));
  }
  @override
  bool shouldRepaint(_Assembly old) => old.t!=t;
}
