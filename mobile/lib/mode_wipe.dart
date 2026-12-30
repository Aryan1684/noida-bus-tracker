import 'dart:math' as math;
import 'package:flutter/material.dart';

/// Mirrors frontend/mode-switch.js and mode-switch.css. Change the live
/// scaffold only while the brush covers it, so we never duplicate a map.
class ModeWipe extends StatefulWidget {
  const ModeWipe({super.key, required this.child});
  final Widget child;
  @override
  ModeWipeState createState() => ModeWipeState();
}

class ModeWipeState extends State<ModeWipe>
    with SingleTickerProviderStateMixin {
  late final clock = AnimationController(vsync: this)..addListener(_tick);
  VoidCallback? pending;
  bool normal = false;
  void switchMode(bool simple, VoidCallback commit) {
    if (clock.isAnimating) return;
    if (MediaQuery.disableAnimationsOf(context)) {
      commit();
      return;
    }
    normal = !simple;
    pending = commit;
    clock.duration = Duration(milliseconds: simple ? 400 : 550);
    clock.forward(from: 0);
  }

  void _tick() {
    if (clock.value >= 665 / 1415 && pending != null) {
      final change = pending!;
      pending = null;
      change();
    }
  }

  @override
  void dispose() {
    clock.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
    animation: clock,
    child: widget.child,
    builder: (context, child) {
      final active = clock.isAnimating && clock.value < 1;
      return Stack(
        fit: StackFit.expand,
        children: [
          AbsorbPointer(absorbing: active, child: child),
          if (active)
            ExcludeSemantics(
              child: RepaintBoundary(
                child: CustomPaint(
                  key: const ValueKey('mode-wipe'),
                  painter: _Ink(clock.value * 1415, normal),
                ),
              ),
            ),
        ],
      );
    },
  );
}

class _Ink extends CustomPainter {
  final double ms;
  final bool normal;
  _Ink(this.ms, this.normal);
  static const navy = Color(0xff192342), cream = Color(0xfffffbed);
  static final loop =
      (Path()
            ..moveTo(-12, 23)
            ..cubicTo(17, -10, 90, -15, 102, 24)
            ..cubicTo(117, 73, 74, 114, 30, 102)
            ..cubicTo(-22, 87, -1, 16, 48, 16)
            ..cubicTo(101, 16, 85, 87, 40, 82)
            ..cubicTo(4, 78, 24, 35, 58, 45)
            ..cubicTo(88, 54, 101, 81, 107, 115))
          .computeMetrics()
          .first;
  static const cover = <List<double>>[
    [0, 0, 5],
    [.28, 119, 9],
    [.46, 257, 20],
    [.65, 444, 39],
    [.8, 520, 44],
    [1, 603, 52],
  ];
  static const reveal = <List<double>>[
    [0, 0, 52],
    [.24, 91, 44],
    [.5, 314, 32],
    [.7, 505, 15],
    [.88, 625, 9],
    [1, 670, 2],
  ];
  void brush(Canvas c, Size size) {
    if (ms >= 505 && ms < 940) {
      c.drawColor(navy, BlendMode.srcOver);
      return;
    }
    final opening = ms >= 940;
    final t = opening ? (ms - 940) / 475 : ms / 505;
    final stops = opening ? reveal : cover;
    final i = stops.indexWhere((p) => p[0] > t);
    if (i < 1) return;
    final a = stops[i - 1], b = stops[i];
    double mix(int j) => a[j] + (b[j] - a[j]) * (t - a[0]) / (b[0] - a[0]);
    final d = mix(1);
    c.save();
    if (normal) {
      c.translate(size.width, 0);
      c.scale(-1, 1);
    }
    c.scale(size.width / 100, size.height / 100);
    c.drawPath(
      loop.extractPath(opening ? d : 0, opening ? loop.length : d),
      Paint()
        ..color = navy
        ..style = PaintingStyle.stroke
        ..strokeWidth = mix(2)
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round,
    );
    c.restore();
  }

  double phase(int start, int duration) =>
      ((ms - start) / duration).clamp(0.0, 1.0);
  @override
  void paint(Canvas c, Size size) {
    c.save();
    c.clipRect(Offset.zero & size);
    brush(c, size);
    if (ms >= 320 && ms < 1080) logo(c, size);
    c.restore();
  }

  void logo(Canvas c, Size size) {
    final leaving = ms >= 785;
    const snap = Cubic(.22, .85, .35, 1.25);
    final side = (size.shortestSide * .30).clamp(106.0, 154.0);
    final font = (size.width * .04).clamp(18.0, 24.0);
    final caption = Curves.easeOut.transform(
      leaving ? 1 - phase(800, 145) : phase(480, 145),
    );
    c.translate(size.width / 2, (size.height - 2 - font * 1.2) / 2);
    if (caption > 0) {
      final label = TextPainter(
        text: TextSpan(
          text: 'Noida Bus Tracker',
          style: TextStyle(
            color: cream.withValues(alpha: caption),
            fontWeight: FontWeight.w800,
            fontSize: font,
            letterSpacing: -.6,
          ),
        ),
        textDirection: TextDirection.ltr,
      )..layout();
      label.paint(
        c,
        Offset(-label.width / 2, side / 2 + 2 + 9 * (1 - caption)),
      );
      label.dispose();
    }
    final exit = Curves.easeIn.transform(phase(785, 275));
    final entry = 1 - const Cubic(.35, 0, .15, 1).transform(phase(320, 345));
    c.transform(
      (Matrix4.identity()
            ..setEntry(3, 2, -1 / 420)
            ..rotateY((35 * exit - 48 * entry) * math.pi / 180)
            ..rotateX((17 * entry - 8 * exit) * math.pi / 180))
          .storage,
    );
    final s = side / 128;
    c.scale(s);
    c.translate(-64, -64);
    Paint ink(Color color, double opacity) =>
        Paint()..color = color.withValues(alpha: opacity.clamp(0.0, 1.0));
    final body = leaving
        ? Curves.easeOut.transform(1 - phase(815, 235))
        : snap.transform(phase(370, 245));
    c.save();
    c.translate(0, -55 * (1 - body) / s);
    c.drawPath(
      Path()
        ..moveTo(18, 83)
        ..lineTo(32, 44)
        ..quadraticBezierTo(34, 37, 42, 37)
        ..lineTo(95, 37)
        ..quadraticBezierTo(104, 37, 106, 46)
        ..lineTo(112, 72)
        ..quadraticBezierTo(114, 82, 107, 88)
        ..lineTo(101, 92)
        ..lineTo(21, 92)
        ..quadraticBezierTo(15, 92, 18, 83)
        ..close(),
      ink(const Color(0xff72f2bd), body),
    );
    c.drawPath(
      Path()
        ..moveTo(32, 71)
        ..lineTo(40, 48)
        ..lineTo(50, 48)
        ..lineTo(61, 63)
        ..lineTo(67, 48)
        ..lineTo(77, 48)
        ..lineTo(68, 74)
        ..lineTo(57, 74)
        ..lineTo(46, 59)
        ..lineTo(41, 74)
        ..lineTo(31, 74)
        ..close()
        ..moveTo(84, 48)
        ..lineTo(95, 48)
        ..lineTo(100, 67)
        ..lineTo(78, 67)
        ..close(),
      ink(navy, body),
    );
    c.drawPath(
      Path()
        ..moveTo(98, 74)
        ..lineTo(106, 74)
        ..lineTo(104, 80)
        ..lineTo(96, 80)
        ..close(),
      ink(cream, body),
    );
    c.restore();
    final roll = leaving
        ? const Cubic(.2, .6, .45, 1).transform(1 - phase(830, 250))
        : const Cubic(.4, 0, .15, 1).transform(phase(320, 245));
    for (final dir in [-1, 1]) {
      final pos = Offset(
        (dir < 0 ? 36 : 91) +
            dir * math.min(size.width * .55, 310.0) * (1 - roll) / s,
        91 - dir * 26 * (1 - roll) / s,
      );
      c.drawCircle(pos, 12, ink(navy, roll / .32));
      c.drawCircle(pos, 6, ink(cream, roll / .32));
    }
    final roof = leaving
        ? 1 - Curves.easeIn.transform(phase(785, 225))
        : snap.transform(phase(470, 195));
    c.translate(
      (leaving ? 64 : 52) * (1 - roof) / s,
      -(leaving ? 58 : 42) * (1 - roof) / s,
    );
    if (leaving) {
      c.translate(64, 64);
      c.rotate((1 - roof) * 8 * math.pi / 180);
      c.translate(-64, -64);
    }
    c.drawPath(
      Path()
        ..moveTo(38, 33)
        ..lineTo(46, 23)
        ..lineTo(88, 23)
        ..lineTo(80, 33)
        ..close(),
      ink(const Color(0xffff785d), roof),
    );
  }

  @override
  bool shouldRepaint(_Ink old) => old.ms != ms || old.normal != normal;
}
