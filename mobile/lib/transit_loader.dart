import 'dart:math' as math;
import 'package:flutter/material.dart';

/// The same electric low-floor coach at icon, loading and transition scales.
class TransitLoader extends StatefulWidget {
  final String label;
  final bool compact;
  const TransitLoader({super.key, required this.label, this.compact=false});
  @override State<TransitLoader> createState()=>_TransitLoaderState();
}
class _TransitLoaderState extends State<TransitLoader> with SingleTickerProviderStateMixin {
  late final clock=AnimationController(vsync:this,duration:const Duration(milliseconds:2400));
  @override void didChangeDependencies(){
    super.didChangeDependencies();
    if(MediaQuery.disableAnimationsOf(context)){clock.stop();clock.value=.5;}
    else if(!clock.isAnimating){clock.repeat();}
  }
  @override void dispose(){clock.dispose();super.dispose();}
  @override Widget build(BuildContext context){
    final dark=Theme.of(context).brightness==Brightness.dark;
    final art=RepaintBoundary(child:SizedBox(width:widget.compact?48:300,height:widget.compact?24:108,
      child:CustomPaint(painter:_Road(clock,dark,compact:widget.compact))));
    return Semantics(label:widget.label,liveRegion:!widget.compact,child:ExcludeSemantics(
      child:widget.compact?art:Column(mainAxisSize:MainAxisSize.min,children:[
        art,const SizedBox(height:6),Text(widget.label,textAlign:TextAlign.center,style:const TextStyle(fontWeight:FontWeight.w600)),const SizedBox(height:8)
      ])));
  }
}

class _Road extends CustomPainter{
 final Animation<double> clock;
 final bool dark,compact,crossing,reverse;
 _Road(this.clock,this.dark,{this.compact=false,this.crossing=false,this.reverse=false}):super(repaint:clock);
 @override void paint(Canvas c,Size size){
   final t=crossing?Curves.easeInOutSine.transform(clock.value):clock.value,w=size.width,h=size.height;
   if(w<=0||h<=0)return;
   c.save();
   c.clipRect(Offset.zero&size);
   if(reverse){c.translate(w,0);c.scale(-1,1);}
   final busWidth=compact?w*.9:math.min(w*.62,176.0);
   final x=crossing?(w+busWidth)*t-busWidth:(w-busWidth)/2;
   final p=Paint();
   if(!compact){
     final alpha=crossing?math.min(1.0,math.min(t,1-t)*7):1.0;
     final sky=dark?const Color(0xff102c38):const Color(0xffdcf3f2);
     final town=dark?const Color(0xff244453):const Color(0xffa0cece);
     final y=h-18;
     c.clipRRect(RRect.fromRectAndRadius(Offset.zero&size,Radius.circular(crossing?0:16)));
     c.drawRect(Offset.zero&size,Paint()..shader=LinearGradient(begin:Alignment.topCenter,end:Alignment.bottomCenter,
       colors:[sky.withValues(alpha:crossing?0:alpha),sky.withValues(alpha:alpha)]).createShader(Offset.zero&size));
     if(!crossing){
       c.drawCircle(Offset(w*.76,24),13,p..color=Color(dark?0xfffff6cb:0xffffc878));
       for(int i=-1;i<=w~/60+1;i++){
         final start=i*60-t*60;
         for(final (dx,bh) in [(0,44),(19,65),(34,36)]){
           c.drawRect(Rect.fromLTWH(start+dx,y-bh,17,bh.toDouble()),p..color=town);
           for(int j=0;j<5;j++){
             c.drawRect(Rect.fromLTWH(start+dx+3,y-bh+5+j*7,10,2),p..color=Color(dark?0x80ffcf82:0x60ffffff));
           }
         }
       }
       for(int i=-1;i<=w~/118+1;i++){
         final px=i*118-t*118;
         c.drawRect(Rect.fromLTWH(px,48,7,42),p..color=Color(dark?0xff375866:0xff809fa3));
         c.drawRect(Rect.fromLTWH(px-7,48,21,5),p);
       }
       c.drawRect(Rect.fromLTWH(0,43,w,7),p..color=Color(dark?0xff507181:0xff779599));
       c.drawRect(Rect.fromLTWH(0,43,w,2),p..color=const Color(0xffc3d7dc));
     }
     c.drawRect(Rect.fromLTWH(0,y,w,18),p..color=const Color(0xff273643).withValues(alpha:alpha));
     for(int i=-1;i<=w~/48+1;i++){
       final px=48*i-(crossing?0.0:(t*480)%48);
       c.drawRect(Rect.fromLTWH(px,y+11,24,1.7),p..color=Colors.white.withValues(alpha:alpha*.67));
     }
   }
   final scale=busWidth/246;
   final distance=crossing?(w+busWidth)*t/scale:math.pi*24*9*t;
   c.translate(x,(compact?h*.91:h-13)-scale*91);
   c.scale(scale);
   _coach(c,distance,compact);
   c.restore();
 }

 void _coach(Canvas c,double distance,bool small){
   final p=Paint();
   void box(double x,double y,double w,double h,int color,[double r=0]){
     c.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(x,y,w,h),Radius.circular(r)),p..color=Color(color));
   }
   void poly(List<Offset> points,int color)=>c.drawPath(Path()..addPolygon(points,true),p..color=Color(color));
   void metal(Rect r,List<Color> colors,double radius){
     c.drawRRect(RRect.fromRectAndRadius(r,Radius.circular(radius)),Paint()..shader=LinearGradient(begin:Alignment.topCenter,end:Alignment.bottomCenter,colors:colors).createShader(r));
   }
   c.drawOval(const Rect.fromLTWH(5,83,231,12),p..color=const Color(0x44061521));
   box(13,74,211,10,0xff101f26,4);
   c.save();
   c.translate(0,math.sin(distance/29)*.4);
   // Roof equipment and a foreshortened front face.
   box(38,8,116,12,0xff88999e,4);box(40,7,111,4,0xffe3edef,2);
   for(int i=0;i<13;i++)box(45+i*4,11,2,4,0xff54666e);
   poly(const [Offset(6,20),Offset(22,13),Offset(221,13),Offset(234,19),Offset(193,25)],0xffd7f1e8);
   metal(const Rect.fromLTWH(5,17,194,64),const [Color(0xffedfffa),Color(0xff9edfd1),Color(0xff09a18c),Color(0xff00695f)],7);
   box(5,21,195,35,0xff0c2029,4);
   for(int i=0;i<10;i++){
     final x=9+i*18.3;
     metal(Rect.fromLTWH(x,25,16.5,27),const [Color(0xff193445),Color(0xff4e7586),Color(0xff243d4b)],1);
     box(x,31,16.5,1,0xff122b37);
     if(!small){
       box(x+2,45,6,6,0xff172f3e,2);
       box(x+2,26,1,22,0x527bc4d5);
     }
   }
   poly(const [Offset(5,56),Offset(73,56),Offset(124,72),Offset(198,72),Offset(198,76),Offset(115,76),Offset(55,60),Offset(5,60)],0xffb8eb65);
   box(6,77,189,4,0xff263840,1);
   for(final x in [88.0,162.0]){
     box(x,22,24,57,0xff0e202a,1);
     for(int i=0;i<2;i++){
       box(x+2+i*11,25,9,47,0xff38586a,1);
       box(x+3+i*11,27,1,42,0xff8cabb2);
       box(x+2+i*11,54,9,2,0xff122b36);
     }
     box(x+1,76,22,1.5,0xffffd965);
   }
   for(int i=0;i<5;i++)box(10,64+i*2,13,1,0xff014d51);
   box(5,61,3,10,0xfffd5936,1);
   box(187,17,48,64,0xff00746a,7);
   box(188,18,46,46,0xff0d2028,6);
   metal(const Rect.fromLTWH(191,29,40,30),const [Color(0xff648e9e),Color(0xff243d50)],3);
   poly(const [Offset(206,29),Offset(220,29),Offset(206,58),Offset(193,58)],0x3ec6f3ff);
   box(191,57,40,3,0xff182832,1);
   box(194,20,34,7,0xff101615,1);
   if(!small){
     c.save();if(reverse){c.translate(422,0);c.scale(-1,1);}
     final sign=TextPainter(text:const TextSpan(text:'NOIDA',style:TextStyle(color:Color(0xffffb744),fontSize:6.5,fontWeight:FontWeight.w900,letterSpacing:1)),textDirection:TextDirection.ltr)..layout();
     sign.paint(c,Offset(211-sign.width/2,19));sign.dispose();c.restore();
   }
   for(final x in [192.0,223.0]){
     box(x,66,9,4,0xfffff7d5,2);box(x,71,9,1.5,0xffffb22a);
   }
   box(204,70,14,4,0xffffc433,1);
   box(189,76,45,4,0xff25343a,2);box(231,26,10,2,0xff1a313c);box(238,26,5,10,0xff1d3540,2);
   c.restore();
   for(final axle in [42.0,145.0]){
     c.save();c.translate(axle,79);
     for(final (radius,color) in [(14.0,0xff10262b),(12.0,0xff13212a),(8.0,0xffb6c2c6),(6.0,0xff667a82),(3.0,0xffdfe9eb)]){
       c.drawCircle(Offset.zero,radius,p..color=Color(color));
     }
     c.rotate(distance/12);
     for(int i=0;i<6;i++){
       c.drawCircle(const Offset(0,5),1.1,p..color=const Color(0xff172b36));
       c.rotate(math.pi/3);
     }
     c.restore();
   }
 }
 @override bool shouldRepaint(_Road old)=>old.clock!=clock||old.dark!=dark||old.compact!=compact||old.crossing!=crossing||old.reverse!=reverse;
}

class BusTransition extends StatefulWidget{
 final int page;
 final Widget child;
 const BusTransition({super.key,required this.page,required this.child});
 @override State<BusTransition> createState()=>_BusTransitionState();
}
class _BusTransitionState extends State<BusTransition> with SingleTickerProviderStateMixin{
 late final clock=AnimationController(vsync:this,duration:const Duration(milliseconds:850),value:1);
 bool back=false;
 @override void didUpdateWidget(BusTransition old){
  super.didUpdateWidget(old);
  if(widget.page!=old.page){
    back=widget.page<old.page;
    if(MediaQuery.disableAnimationsOf(context)){clock.stop();clock.value=1;}else{clock.forward(from:0);}
  }
 }
 @override void dispose(){clock.dispose();super.dispose();}
 @override Widget build(BuildContext context)=>AnimatedBuilder(animation:clock,child:widget.child,builder:(context,child){
   final t=clock.value,enter=Curves.easeOutCubic.transform((t*2.2).clamp(0.0,1.0));
   return Stack(fit:StackFit.expand,clipBehavior:Clip.hardEdge,children:[
     Transform.translate(offset:Offset((back?-22:22)*(1-enter),0),child:Opacity(opacity:.84+.16*enter,child:child)),
     if(t<1)Positioned(left:0,right:0,bottom:0,height:93,child:IgnorePointer(child:RepaintBoundary(child:CustomPaint(
       key:const ValueKey('coach-crossing'),painter:_Road(clock,Theme.of(context).brightness==Brightness.dark,crossing:true,reverse:back)))))
   ]);
 });
}
