import 'speed_history_chart.dart';
import 'package:flutter/material.dart';
import 'journey.dart';
import 'verified.dart';
import 'commute.dart' show LocalText;
import 'route_catalogue.dart';

class NearbyCard extends StatelessWidget {
  final Bus bus;
  final bool saved, following,expanded;
  final VoidCallback? toggle;
  final VoidCallback save, follow;
  const NearbyCard({super.key,required this.bus,required this.saved,required this.following,
    this.toggle,this.expanded=false,required this.save,required this.follow});

  @override
  Widget build(BuildContext context){
    final t=context.tr, scheme=Theme.of(context).colorScheme;
    final id=bus['bus_id'].toString(), type=vehicleType(id);
    final dd=type=='double', known=dd||type=='normal';
    final dark=scheme.brightness==Brightness.dark;
    final accent=dd?(dark?const Color(0xffffb095):const Color(0xffa43313)):
      known?(dark?const Color(0xff86ddbe):const Color(0xff00654f)):scheme.onSurfaceVariant;
    final age=gpsAge(bus), fresh=live(bus);
    final status=fresh?t('Live','लाइव'):t('Last known','पिछली लोकेशन');
    final ago=age==null?t('Time unknown','समय अज्ञात'):age<60?t('${age}s ago','$age सेकंड पहले'):t('${age~/60}m ago','${age~/60} मिनट पहले');
    final km=number(bus['distance_km']);
    final next=bus['likely_next_stop']?.toString();
    final minutes=number(bus['eta_minutes'])?.ceil();
    final eta=fresh && bus['eta_status']=='arriving'?t('Arriving','पहुँच रही है'):
      fresh && bus['eta_status']=='estimated' && minutes!=null && minutes>0?t('~$minutes min','~$minutes मिनट'):
      t('ETA unavailable','समय उपलब्ध नहीं');
    final direction=[bus['likely_destination'],bus['likely_towards']].whereType<String>().where((e)=>e.isNotEmpty).firstOrNull;
    final route=RouteCatalogue.busRoute(bus);
    final speed=number(bus['speed']);
    return Card(margin:const EdgeInsets.only(top:12),elevation:0,color:scheme.surface,
      shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(21),side:BorderSide(color:following?scheme.primary:scheme.outlineVariant,width:following?2:1)),
      clipBehavior:Clip.antiAlias,child:InkWell(onTap:toggle,child:Padding(padding:const EdgeInsets.fromLTRB(14,10,10,10),
      child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        Row(children:[if(following) Icon(Icons.push_pin_rounded,size:19,color:scheme.primary),Expanded(child:Text(id,style:const TextStyle(fontWeight:FontWeight.w900,fontSize:17,letterSpacing:.4))),
          IconButton(onPressed:save,icon:Icon(saved?Icons.star_rounded:Icons.star_outline_rounded,color:saved?const Color(0xffcf8218):scheme.onSurfaceVariant),
          tooltip:saved?t('Remove favourite','पसंदीदा से हटाएँ'):t('Save bus','बस सेव करें'))]),
        Row(children:[Container(width:86,height:63,decoration:BoxDecoration(color:accent.withValues(alpha:.09),borderRadius:BorderRadius.circular(13)),
          child:CustomPaint(painter:_SideBus(dd,known))),const SizedBox(width:12),
          Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
            Text(dd?t('Double-decker','डबल डेकर'):known?t('Normal','सामान्य'):t('Type unconfirmed','प्रकार की पुष्टि नहीं'),style:TextStyle(color:accent,fontWeight:FontWeight.w800,fontSize:14)),
            if(km!=null)Text(km<1?t('${(km*1000).round()} m away','${(km*1000).round()} मीटर दूर'):t('${km.toStringAsFixed(1)} km away','${km.toStringAsFixed(1)} किमी दूर'),style:const TextStyle(fontSize:18,fontWeight:FontWeight.w700)),
            if(fresh&&speed!=null)Text(speed<3?t('Stopped','रुकी है'):t('${speed.round()} km/h','${speed.round()} किमी/घं'),style:TextStyle(fontSize:12,color:scheme.onSurfaceVariant))
          ]))]),
        const SizedBox(height:10),
        if(direction!=null||route!=null)Text([if(route!=null)route,if(direction!=null)t('Towards $direction','$direction की ओर')].join(' · '),style:const TextStyle(fontWeight:FontWeight.w700)),
        if(fresh)Padding(padding:const EdgeInsets.only(top:5),child:Text(
          [if(next!=null&&next.isNotEmpty)t('Next · $next','अगला स्टॉप · $next'),eta].join(' · '),
          style:TextStyle(fontWeight:FontWeight.w700,color:scheme.primary))),
        if(!fresh)Text(t('Location may have changed','बस की जगह बदल सकती है।')),
        if(toggle!=null)...[
          const SizedBox(height:8),
          Row(children:[Icon(Icons.show_chart_rounded,color:accent,size:20),const SizedBox(width:6),
            Expanded(child:Text(t('Speed history','गति का इतिहास'),style:TextStyle(fontWeight:FontWeight.w600,color:accent))),
            AnimatedRotation(turns:expanded ? 0.5 : 0,duration:const Duration(milliseconds:200),child:const Icon(Icons.expand_more))]),
          AnimatedSize(duration:MediaQuery.disableAnimationsOf(context)?Duration.zero:const Duration(milliseconds:280),alignment:Alignment.topCenter,
            curve:Curves.easeOutCubic,child:expanded?SpeedHistoryChart(samples:bus['speed_history'],serverTime:bus['history_server_time']??bus['gps_fix_time'],currentSpeed:speed,currentValid:fresh&&bus['speed_valid']!=false):const SizedBox.shrink())
        ],
        const Divider(height:18),
        Row(children:[Icon(fresh?Icons.sensors:Icons.history,size:17,color:fresh?scheme.primary:scheme.error),const SizedBox(width:6),
          Expanded(child:Text('$status · $ago',style:TextStyle(fontSize:12,color:fresh?scheme.onSurfaceVariant:scheme.error))),
          TextButton(key:ValueKey("track-$id"),onPressed:follow,child:Text(following?t('Stop tracking','ट्रैकिंग रोकें'):t('Track bus','ट्रैक करें'))),
          const SizedBox(width:4)])
      ]))));
  }
}

class _SideBus extends CustomPainter {
  final bool dd, known;
  const _SideBus(this.dd,this.known);
  @override
  void paint(Canvas c,Size size){
    final p=Paint();
    void box(double x,double y,double w,double h,int color,[double r=0])=>c.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(x,y,w,h),Radius.circular(r)),p..color=Color(color));
    final body=dd?0xffd94e26:known?0xff07866f:0xff697780;
    final y=dd?9.0:22.0;
    box(6,50,75,4,0x28162930,3);
    box(16,y-3,36,5,0xffb7c7cc,2);
    box(5,y,76,49-y,body,6);
    for(final top in [26.0,if(dd)12.0]){
      box(7,top,72,11,0xff152d39,2);
      for(int i=0;i<7;i++)box(9+i*10,top+1,8,8,i.isEven?0xff709aab:0xff548093,1);
    }
    box(5,39,75,2,0xffffeac2);
    box(55,26,12,22,0xff142936,1);
    box(56,27,4,17,0xff6294a7);box(62,27,4,17,0xff6294a7);
    box(77,43,4,3,0xffffe994,1);
    for(final x in [18.0,71.0]){
      c.drawCircle(Offset(x,48),5.8,p..color=const Color(0xff182834));
      c.drawCircle(Offset(x,48),2.8,p..color=const Color(0xffcfdbdb));
    }
  }
  @override bool shouldRepaint(_SideBus old)=>dd!=old.dd||known!=old.known;
}
