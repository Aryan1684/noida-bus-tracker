import 'package:flutter/material.dart';

/// Only server-provided timestamped fixes, never fabricated or repeated refreshes.
List<Offset> recentSpeedFixes(dynamic raw, DateTime now) {
  final end=now.millisecondsSinceEpoch.toDouble()/1000;
  final byTime=<double,double>{};
  if(raw is List) {
    for(final p in raw) {
      if(p is! Map || p['time'] is! num || p['speed'] is! num)continue;
      final t=(p['time'] as num).toDouble(), v=(p['speed'] as num).toDouble();
      if(t.isFinite && v.isFinite && t>=end-1800 && t<=end && v>=0 && v<=120)byTime[t]=v;
    }
  }
  final times=byTime.keys.toList()..sort();
  return times.map((t)=>Offset(t,byTime[t]!)).toList();
}
class SpeedHistoryChart extends StatelessWidget {
  final dynamic samples;
  const SpeedHistoryChart({super.key, required this.samples});
  @override
  Widget build(BuildContext context) {
    final now=DateTime.now(), points=recentSpeedFixes(samples,now), colors=Theme.of(context).colorScheme;
    return Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      Row(children:[const Expanded(child:Text('SPEED · LAST 30 MIN',style:TextStyle(fontSize:11,fontWeight:FontWeight.w800))),Text('${points.length} ${points.length==1?'fix':'fixes'}',style:const TextStyle(fontSize:11))]),
      const SizedBox(height:8),
      if(points.length<2) Text(points.isEmpty?'Waiting for genuine GPS speed readings.':'Only one valid GPS reading is available.',style:TextStyle(fontSize:12,color:colors.onSurfaceVariant))
      else Semantics(label:'Speed trend from ${points.length} GPS readings',child:SizedBox(height:92,width:double.infinity,child:CustomPaint(painter:_SpeedPainter(points,now.millisecondsSinceEpoch/1000,colors.primary,colors.outlineVariant)))),
      if(points.length>=2) const Row(mainAxisAlignment:MainAxisAlignment.spaceBetween,children:[Text('30 min ago',style:TextStyle(fontSize:10)),Text('Now',style:TextStyle(fontSize:10))]),
    ]);
  }
}
class _SpeedPainter extends CustomPainter {
  final List<Offset> fixes;
  final double end;
  final Color color, grid;
  const _SpeedPainter(this.fixes,this.end,this.color,this.grid);
  @override void paint(Canvas canvas,Size size) {
    final p=Paint()..isAntiAlias=true..color=grid..strokeWidth=1;
    for(var i=0;i<4;i++) {final y=4+i*(size.height-8)/3;canvas.drawLine(Offset(0,y),Offset(size.width,y),p);}
    final max=fixes.fold<double>(40,(v,p)=>p.dy>v?p.dy:v);
    Offset point(Offset p)=>Offset(((p.dx-end+1800)/1800).clamp(0.0,1.0).toDouble()*size.width,4+(1-p.dy/max)*(size.height-8));
    p..color=color..strokeWidth=2..strokeCap=StrokeCap.round;
    for(var i=0;i<fixes.length;i++){
      if(i>0 && fixes[i].dx-fixes[i-1].dx<=180)canvas.drawLine(point(fixes[i-1]),point(fixes[i]),p);
      canvas.drawCircle(point(fixes[i]),2.5,p);
    }
  }
  @override bool shouldRepaint(covariant _SpeedPainter old)=>true;
}
