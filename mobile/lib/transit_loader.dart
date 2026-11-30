import 'dart:math' as math;
import 'package:flutter/material.dart';

/// Branded transit animation. No indeterminate circular progress indicators.
class TransitLoader extends StatefulWidget {
  final String label;
  final bool compact;
  const TransitLoader({super.key, required this.label, this.compact = false});
  @override
  State<TransitLoader> createState() => _TransitLoaderState();
}

class _TransitLoaderState extends State<TransitLoader> with SingleTickerProviderStateMixin {
  late final AnimationController clock = AnimationController(vsync: this, duration: const Duration(milliseconds: 1800));
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context)) {
      clock.stop();
      clock.value = .5;
    } else if (!clock.isAnimating) {
      clock.repeat();
    }
  }
  @override
  void dispose() { clock.dispose(); super.dispose(); }
  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Semantics(label: widget.label, liveRegion: !widget.compact, child: ExcludeSemantics(
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        RepaintBoundary(child: SizedBox(width: widget.compact ? 27 : 236, height: widget.compact ? 22 : 112,
          child: AnimatedBuilder(animation: clock, builder: (_, __) => CustomPaint(
            painter: _TransitPainter(clock.value, colors.primary, colors.surfaceContainerHighest, widget.compact),
          )))),
        if (!widget.compact) ...[
          const SizedBox(height: 8),
          Text(widget.label, textAlign: TextAlign.center, style: TextStyle(fontWeight: FontWeight.w700, color: colors.onSurface)),
          const SizedBox(height: 3),
          Text('Noida electric transit', style: TextStyle(fontSize: 11, color: colors.onSurfaceVariant)),
        ],
      ]),
    ));
  }
}

class _TransitPainter extends CustomPainter {
  final double t;
  final Color accent, surface;
  final bool compact;
  const _TransitPainter(this.t, this.accent, this.surface, this.compact);
  @override
  void paint(Canvas c, Size size) {
    c.save();
    c.scale(size.width / 236, size.height / 112);
    final p=Paint()..isAntiAlias=true;
    final bounce=math.sin(t*math.pi*4)*2.5;
    if (!compact) {
      p.color=surface;
      c.drawRRect(RRect.fromRectAndRadius(const Rect.fromLTWH(0,0,236,112),const Radius.circular(20)),p);
      p.color=accent.withValues(alpha:.12);
      for(var i=0;i<6;i++){
        final x=(i*48-t*96)%288-26;
        c.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(x,21+(i%3)*8,18,36-(i%3)*8),const Radius.circular(3)),p);
      }
    }
    p.color=const Color(0xff29334c);
    c.drawRRect(RRect.fromRectAndRadius(const Rect.fromLTWH(9,71,218,27),const Radius.circular(13)),p);
    p.color=const Color(0xffd9e5ef);
    for(var i=0;i<8;i++){
      final x=18+(i*32-t*64)%192;
      c.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(x,85,15,2),const Radius.circular(1)),p);
    }
    c.save();
    c.translate(0,bounce);
    p.color=Colors.black.withValues(alpha:.18);
    c.drawOval(const Rect.fromLTWH(64,76,118,13),p);
    // Extruded side and roof give the coach depth without a GPU-heavy 3D scene.
    final roof=Path()..moveTo(60,29)..lineTo(78,18)..lineTo(169,18)..lineTo(185,29)..close();
    p.color=Color.lerp(accent,Colors.white,.55)!;
    c.drawPath(roof,p);
    final side=Path()..moveTo(169,29)..lineTo(185,19)..lineTo(185,65)..lineTo(169,79)..close();
    p.color=Color.lerp(accent,const Color(0xff152340),.5)!; c.drawPath(side,p);
    p.color=accent; c.drawRRect(RRect.fromRectAndRadius(const Rect.fromLTWH(60,29,111,50),const Radius.circular(8)),p);
    p.color=const Color(0xff132638); c.drawRRect(RRect.fromRectAndRadius(const Rect.fromLTWH(67,35,96,21),const Radius.circular(4)),p);
    p.color=const Color(0xff92cddd);
    for(var i=0;i<4;i++) c.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(70+i*23,38,19,15),const Radius.circular(2)),p);
    p.color=Colors.white.withValues(alpha:.86); c.drawRect(const Rect.fromLTWH(69,61,89,3),p);
    for(final x in [78.0,151.0]){
      p.color=const Color(0xff121a2b);c.drawCircle(Offset(x,78),9,p);
      p.color=const Color(0xff9cb2bd);c.drawCircle(Offset(x,78),4,p);
    }
    p.color=const Color(0xffffe5a5);c.drawRRect(RRect.fromRectAndRadius(const Rect.fromLTWH(163,61,6,7),const Radius.circular(2)),p);
    c.restore();
    if(!compact){
      for(var i=0;i<3;i++){
        p.color=accent.withValues(alpha: .25+.75*(.5+.5*math.sin(t*math.pi*2-i*1.3)));
        c.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(94+i*17,103,13,3),const Radius.circular(2)),p);
      }
    }
    c.restore();
  }
  @override bool shouldRepaint(covariant _TransitPainter old)=>old.t!=t||old.accent!=accent||old.surface!=surface||old.compact!=compact;
}
