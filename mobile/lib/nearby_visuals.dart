import 'app_experience.dart';
import 'dart:math' as math;
import 'package:flutter/material.dart';

/// An illustrated departure board; the painted coach is decorative.
class NearbyBoard extends StatelessWidget {
  final VoidCallback openFleet;
  final VoidCallback? openRoutes;
  final int count;
  final double radius;
  final bool checked;
  final SeasonalEvent? event;
  final bool effects;
  final VoidCallback? onToggle;
  const NearbyBoard({super.key,required this.openFleet,this.openRoutes,required this.count,
    required this.radius,required this.checked,this.event,this.effects=true,this.onToggle});

  @override
  Widget build(BuildContext context) {
    final hi=Localizations.localeOf(context).languageCode=='hi';
    final colors = Theme.of(context).colorScheme;
    final reduced = MediaQuery.disableAnimationsOf(context);
    return ClipRRect(borderRadius:BorderRadius.circular(24), child:ColoredBox(
      color:Color.alphaBlend(((effects?event?.color:null)??colors.primary).withValues(alpha:(effects&&event!=null)?0.42:0.18),const Color(0xff053e40)),
      child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        Padding(padding:const EdgeInsets.fromLTRB(20,18,16,0),child:Column(
          crossAxisAlignment:CrossAxisAlignment.start,children:[
            Text(hi?'आसपास की बसें':'Nearby buses',style:const TextStyle(color:Colors.white,fontSize:28,fontWeight:FontWeight.w800,letterSpacing:-1)),
            if(event!=null) Padding(padding:const EdgeInsets.only(top:5),child:Wrap(crossAxisAlignment:WrapCrossAlignment.center,spacing:8,runSpacing:4,children:[
              Text(event!.greeting.isEmpty?event!.title:event!.greeting,style:TextStyle(color:event!.accent,fontSize:16,fontWeight:FontWeight.w800)),
              if(onToggle!=null) TextButton.icon(onPressed:onToggle,style:TextButton.styleFrom(foregroundColor:Colors.white,minimumSize:const Size(48,44)),icon:Icon(effects?Icons.ac_unit:Icons.circle_outlined,size:17),label:Text(effects?'Effects on':'Effects off')),
            ])),
            const SizedBox(height:3),
            Text(hi?(checked?'${radius.toStringAsFixed(0)} किमी में $count बसें':'नोएडा और ग्रेटर नोएडा की इलेक्ट्रिक बसें'):checked ? '$count ${count==1?'bus':'buses'} within ${radius.toStringAsFixed(0)} km at last check' : 'Noida & Greater Noida electric buses',
              style:const TextStyle(color:Color(0xffd2dfea),fontSize:13)),
          ])),
        SizedBox(height:96,child:RepaintBoundary(child:TweenAnimationBuilder<double>(
          tween:Tween(begin:reduced?1.0:0.0,end:1.0),duration:reduced?Duration.zero:const Duration(milliseconds:1150),
          curve:Curves.easeOutCubic,builder:(_,value,child)=>CustomPaint(
            painter:_Expressway(value,colors.primaryContainer))))),
        Material(color:const Color(0xff063435),child:InkWell(onTap:openFleet,
          child:Padding(padding:const EdgeInsets.symmetric(horizontal:20,vertical:13),
            child:Row(children:[Icon(Icons.map_outlined,color:Color(0xff9ee9cc)),SizedBox(width:10),
              Expanded(child:Text(hi?'इलेक्ट्रिक फ़्लीट मैप':'Electric Fleet Map',style:const TextStyle(color:Colors.white,fontWeight:FontWeight.w700))),
              Icon(Icons.arrow_forward_rounded,color:Colors.white,size:19)])))),
        if(openRoutes!=null) Material(color:const Color(0xff063435),child:InkWell(onTap:openRoutes,
          child:Padding(padding:const EdgeInsets.symmetric(horizontal:20,vertical:13),
            child:Row(children:[Icon(Icons.route_outlined,color:Color(0xffffba9e)),SizedBox(width:10),
              Expanded(child:Text(hi?'रूट':'Routes',style:const TextStyle(color:Colors.white,fontWeight:FontWeight.w700))),
              Icon(Icons.arrow_forward_rounded,color:Colors.white,size:19)])))),
      ])));
  }
}

class _Expressway extends CustomPainter {
  final double progress;
  final Color tint;
  const _Expressway(this.progress,this.tint);
  @override
  void paint(Canvas canvas,Size size) {
    final w=size.width,h=size.height,p=Paint();
    void box(double x,double y,double width,double height,Color c,[double r=0]){
      canvas.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(x,y,width,height),Radius.circular(r)),p..color=c);
    }
    canvas.drawCircle(Offset(w*.84,20),16,p..color=const Color(0xffffa48a));
    // Towers and a raised metro viaduct recede behind the foreground carriageway.
    for(var i=0;i<w/28+2;i++){
      final x=i*28.0-18-(1-progress)*5;
      final towerHeight=14.0+(i*17%31);
      box(x,66-towerHeight,20,towerHeight,const Color(0xff35475c),2);
      for(var y=70-towerHeight;y<63;y+=8){
        box(x+4,y,3,2,const Color(0xff708795));box(x+11,y,3,2,const Color(0xff708795));
      }
    }
    box(0,55,w,4,const Color(0xff759598));
    for(double x=24;x<w;x+=78){box(x,59,4,14,const Color(0xff506c77));}
    box(0,72,w,h-72,const Color(0xff202f42));
    for(double x=-36;x<w;x+=48){box(x-(15*progress)+24,84,24,2,const Color(0xffa7b5ba),1);}
    canvas.save();
    canvas.translate(w*.54-96*(1-progress),0);
    canvas.scale(math.min(1.0,w/340),1);
    canvas.drawOval(const Rect.fromLTWH(-3,74,124,6),p..color=const Color(0xff112230));
    box(17,35,58,5,const Color(0xffff8368),2);
    box(0,40,119,33,Color.lerp(tint,const Color(0xff79e8bb),.55)!,8);
    box(5,45,107,15,const Color(0xff182e40),3);
    for(var i=0;i<7;i++){box(9+i*13,47,10,9,const Color(0xff638d98),1);}
    box(91,58,13,14,const Color(0xff264452),1);
    box(97,58,1,14,const Color(0xff8ba3a2));
    box(108,63,8,3,const Color(0xffffefb6),1);
    box(4,63,51,2,const Color(0xff39886d),1);
    for(final x in [21.0,88.0]){
      canvas.drawCircle(Offset(x,72),7,p..color=const Color(0xff122331));
      canvas.drawCircle(Offset(x,72),3.5,p..color=const Color(0xffc9d7d4));
    }
    canvas.restore();
  }
  @override
  bool shouldRepaint(_Expressway old)=>old.progress!=progress || old.tint!=tint;
}

/// Parse the server's age field without displaying negative or invalid ages.
int? parseGpsAge(Object? value) {
  final seconds = double.tryParse(value?.toString() ?? '');
  if (seconds == null || !seconds.isFinite || seconds < 0) return null;
  return seconds.floor();
}

String formatGpsAge(int seconds) {
  final d = Duration(seconds: seconds);
  if (d.inDays > 0) {
    final hours = d.inHours % 24;
    return '${d.inDays} ${d.inDays == 1 ? 'day' : 'days'}${hours == 0 ? '' : ' $hours hr'} ago';
  }
  if (d.inHours > 0) {
    final minutes = d.inMinutes % 60;
    return '${d.inHours} hr${minutes == 0 ? '' : ' $minutes min'} ago';
  }
  if (d.inMinutes > 0) {
    final remainder = d.inSeconds % 60;
    return '${d.inMinutes} min${remainder == 0 ? '' : ' $remainder sec'} ago';
  }
  return '${d.inSeconds} sec ago';
}

Color gpsAgeColor(int seconds, Brightness brightness) {
  final dark = brightness == Brightness.dark;
  if (seconds < 60) return dark ? const Color(0xff86efac) : const Color(0xff166534);
  if (seconds <= 300) return dark ? const Color(0xfffdba74) : const Color(0xff9a3412);
  return dark ? const Color(0xfffca5a5) : const Color(0xffb91c1c);
}
