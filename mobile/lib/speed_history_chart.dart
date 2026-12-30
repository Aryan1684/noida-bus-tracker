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
// Reject isolated spikes, then weight the centre reading twice. Never bridge GPS gaps.
List<Offset> levelSpeeds(List<Offset> values){
  bool inner(int i)=>i>0&&i+1<values.length&&values[i].dx-values[i-1].dx<=180&&values[i+1].dx-values[i].dx<=180;
  final median=List.generate(values.length,(i){
    if(!inner(i))return values[i].dy;
    return ([values[i-1].dy,values[i].dy,values[i+1].dy]..sort())[1];
  });
  return List.generate(values.length,(i)=>Offset(values[i].dx,inner(i)?
    (median[i-1]+2*median[i]+median[i+1])/4:median[i]));
}
class SpeedHistoryChart extends StatelessWidget {
  final dynamic samples,serverTime,currentSpeed;
  final bool currentValid;
  const SpeedHistoryChart({super.key,required this.samples,this.serverTime,this.currentSpeed,this.currentValid=false});
  @override Widget build(BuildContext context){
    final stamp=double.tryParse('$serverTime');
    final now=stamp!=null&&stamp>0&&stamp<1e11?DateTime.fromMillisecondsSinceEpoch((stamp*1000).round()):DateTime.now();
    final data=levelSpeeds(recentSpeedFixes(samples,now));
    final hi=Localizations.localeOf(context).languageCode=='hi',c=Theme.of(context).colorScheme;
    final v=double.tryParse('$currentSpeed');
    final step=(data.fold<double>(40,(a,b)=>a>b.dy?a:b.dy)/20).ceil()*5;
    return Container(padding:const EdgeInsets.all(12),margin:const EdgeInsets.only(top:10),
      decoration:BoxDecoration(color:c.primary.withValues(alpha:.06),borderRadius:BorderRadius.circular(14)),
      child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        Text(hi?'गति का रुझान · किमी/घं':'Speed trend · km/h',style:const TextStyle(fontWeight:FontWeight.bold)),
        Text([if(currentValid&&v!=null&&v>=0&&v<=120)hi?'अभी ${v.round()} किमी/घं':'Current ${v.round()} km/h',
          hi?'${data.length} GPS रीडिंग':'${data.length} GPS readings'].join(' · '),style:TextStyle(fontSize:12,color:c.onSurfaceVariant)),
        const SizedBox(height:10),
        if(data.length<2)Text(hi?'GPS रीडिंग का इंतज़ार है':'Waiting for more GPS readings')
        else ...[
          Row(children:[SizedBox(height:118,width:29,child:Column(mainAxisAlignment:MainAxisAlignment.spaceBetween,
            crossAxisAlignment:CrossAxisAlignment.start,children:[for(int j=4;j>=0;j--)Text('${j*step}',style:const TextStyle(fontSize:10))])),
            Expanded(child:SizedBox(height:104,child:CustomPaint(painter:_Plot(data,now.millisecondsSinceEpoch/1000,step*4,c.primary,c.outlineVariant))))]),
          Padding(padding:const EdgeInsets.only(left:28),child:Row(mainAxisAlignment:MainAxisAlignment.spaceBetween,children:[
            for(final m in [30,20,10,0]) Text(m==0?(hi?'अंत':'0m'):'−${m}m',style:const TextStyle(fontSize:10))])),
          Text(hi?'स्मूद की गई गति · 30 मिनट':'Smoothed over recent readings · 30 min',style:TextStyle(fontSize:10,color:c.onSurfaceVariant))
        ]
      ]));
  }
}
class _Plot extends CustomPainter{
 final List<Offset> points;
 final double end;
 final int peak;
 final Color color,grid;
 _Plot(this.points,this.end,this.peak,this.color,this.grid);
 @override void paint(Canvas canvas,Size s){
  final p=Paint()..color=grid;
  for(int i=0;i<=4;i++){final y=i*s.height/4;canvas.drawLine(Offset(0,y),Offset(s.width,y),p);}
  Offset xy(Offset q)=>Offset(s.width*(q.dx-end+1800)/1800,s.height*(1-q.dy/peak));
  for(int i=0;i<points.length;){
    var prev=xy(points[i]); final start=prev;
    final path=Path()..moveTo(prev.dx,prev.dy);
    i++;
    while(i<points.length&&points[i].dx-points[i-1].dx<=180){
      final q=xy(points[i]);
      // Monotone cubic tangents preserve plateaus and avoid artificial peaks.
      double slope(Offset a,Offset b)=>(b.dy-a.dy)/(b.dx-a.dx);
      double tangent(double a,double b)=>a*b<=0?0:2*a*b/(a+b);
      final v=slope(prev,q),h=(q.dx-prev.dx)/3;
      final left=prev==start?v:tangent(slope(xy(points[i-2]),prev),v);
      final right=i+1==points.length||points[i+1].dx-points[i].dx>180?v:tangent(v,slope(q,xy(points[i+1])));
      path.cubicTo(prev.dx+h,prev.dy+h*left,q.dx-h,q.dy-h*right,q.dx,q.dy);
      i++;
      prev=q;
    }
    final area=Path.from(path)..lineTo(prev.dx,s.height)..lineTo(start.dx,s.height)..close();
    canvas.drawPath(area,Paint()..shader=LinearGradient(begin:Alignment.topCenter,end:Alignment.bottomCenter,colors:[color.withValues(alpha:.29),color.withValues(alpha:0)]).createShader(Offset.zero&s));
    canvas.drawPath(path,Paint()..color=color..style=PaintingStyle.stroke..strokeWidth=2.5);
    canvas.drawCircle(prev,3,Paint()..color=color);
  }
 }
 @override bool shouldRepaint(_Plot old)=>old.points!=points||old.color!=color;
}
