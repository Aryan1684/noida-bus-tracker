import 'dart:convert';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

const experienceOrigin = 'https://noidabus.netlify.app';
const experiencePaths = {'support.html','community.html','contact.html','privacy.html','about.html'};
const experienceCache = 'app_experience_v1';
const frostPreference = 'app_season_effects_v1';

String _bounded(Object? value, int max) {
  if (value is! String) return '';
  final text=value.trim();
  return text.length>max?text.substring(0,max):text;
}
Color _color(Object? raw, Color fallback) {
  if(raw is! String || !RegExp(r'^#[0-9A-Fa-f]{6}$').hasMatch(raw))return fallback;
  return Color(int.parse('FF${raw.substring(1)}',radix:16));
}
class SeasonalEvent {
  final String id,title,greeting,description,effect,sleepTitle,sleepMessage;
  final DateTime start,end;
  final Color color,accent;
  const SeasonalEvent({required this.id,required this.title,required this.greeting,required this.description,required this.effect,required this.sleepTitle,required this.sleepMessage,required this.start,required this.end,required this.color,required this.accent});
  static SeasonalEvent? parse(Object? raw) {
    if(raw is! Map)return null;
    final id=_bounded(raw['id'],48),title=_bounded(raw['title'],55);
    final startText=_bounded(raw['start'],40),endText=_bounded(raw['end'],40);
    // Require explicit timezone; never interpret a festival in device local time.
    final zoned=RegExp(r'(Z|[+-]\d\d:\d\d)$');
    if(!zoned.hasMatch(startText)||!zoned.hasMatch(endText))return null;
    final start=DateTime.tryParse(startText),end=DateTime.tryParse(endText);
    final effect=_bounded(raw['effect'],20);
    if(!RegExp(r'^[a-z0-9-]+$').hasMatch(id)||title.isEmpty||start==null||end==null||!end.isAfter(start)||end.difference(start)>const Duration(days:60)||!{'snow','confetti','glow','none'}.contains(effect))return null;
    return SeasonalEvent(id:id,title:title,greeting:_bounded(raw['greeting'],80),description:_bounded(raw['description'],180),effect:effect,sleepTitle:_bounded(raw['sleep_title'],65),sleepMessage:_bounded(raw['sleep_message'],220),start:start,end:end,color:_color(raw['color'],const Color(0xff12657c)),accent:_color(raw['accent'],const Color(0xffffe2a1)));
  }
  bool active(DateTime now)=>!now.isBefore(start)&&now.isBefore(end);
  String get colorHex=>'#${(color.toARGB32() & 0xffffff).toRadixString(16).padLeft(6,'0')}';
  String get accentHex=>'#${(accent.toARGB32() & 0xffffff).toRadixString(16).padLeft(6,'0')}';
}
class ExperienceSlot {
  final String id,kind,title,body,path;
  const ExperienceSlot(this.id,this.kind,this.title,this.body,this.path);
  static ExperienceSlot? parse(Object? raw){
    if(raw is! Map||raw['enabled']!=true)return null;
    final id=_bounded(raw['id'],40),kind=_bounded(raw['kind'],20),title=_bounded(raw['title'],65),body=_bounded(raw['body'],180),path=_bounded(raw['path'],64);
    if(!RegExp(r'^[a-z0-9-]+$').hasMatch(id)||!{'support','sponsor','announcement'}.contains(kind)||title.isEmpty||body.isEmpty||(path.isNotEmpty&&!experiencePaths.contains(path))||(kind=='support'&&path!='support.html'))return null;
    return ExperienceSlot(id,kind,title,body,path);
  }
}
class AppExperience {
  final List<SeasonalEvent> events;
  final List<ExperienceSlot> slots;
  const AppExperience(this.events,this.slots);
  static const empty=AppExperience([],[]);
  static AppExperience parse(String text){
    if(text.length>40000)throw const FormatException('Experience config too large');
    final raw=jsonDecode(text);
    if(raw is! Map||raw['schema']!=1||raw['events'] is! List||raw['slots'] is! List)throw const FormatException('Unsupported experience config');
    final events=<SeasonalEvent>[],slots=<ExperienceSlot>[];
    for(final item in (raw['events'] as List).take(30)){final e=SeasonalEvent.parse(item);if(e!=null)events.add(e);}
    for(final item in (raw['slots'] as List).take(6)){final s=ExperienceSlot.parse(item);if(s!=null)slots.add(s);}
    return AppExperience(events,slots);
  }
  SeasonalEvent? active(DateTime now){for(final e in events){if(e.active(now))return e;}return null;}
}
Future<AppExperience> fetchExperience() async {
  final response=await http.get(Uri.parse('$experienceOrigin/app-experience.json'),headers:{'Cache-Control':'no-cache'}).timeout(const Duration(seconds:8));
  if(response.statusCode!=200||response.bodyBytes.length>40000)throw const FormatException('Config unavailable');
  final text=utf8.decode(response.bodyBytes),value=AppExperience.parse(text);
  await (await SharedPreferences.getInstance()).setString(experienceCache,text);
  return value;
}
/// Non-interactive, viewport-sized decoration for any configured seasonal event.
class SeasonalViewport extends StatelessWidget {
  final SeasonalEvent? event;
  final bool enabled;
  final Widget child;
  const SeasonalViewport({super.key,required this.event,required this.enabled,required this.child});
  @override Widget build(BuildContext context) {
    final active=event;
    if(!enabled||active==null||active.effect=='none'||MediaQuery.disableAnimationsOf(context))return child;
    return Stack(fit:StackFit.expand,children:[child,Positioned.fill(child:IgnorePointer(child:ExcludeSemantics(child:RepaintBoundary(child:_SeasonParticles(key:ValueKey(active.id),effect:active.effect,accent:active.accent,animated:true)))) )]);
  }
}
class SeasonalBanner extends StatelessWidget {
  final SeasonalEvent event;
  final bool enabled;
  final VoidCallback onToggle;
  const SeasonalBanner({super.key,required this.event,required this.enabled,required this.onToggle});
  @override Widget build(BuildContext context){
    final reduced=MediaQuery.disableAnimationsOf(context);
    return ClipRRect(borderRadius:BorderRadius.circular(22),child:Stack(children:[
      Positioned.fill(child:DecoratedBox(decoration:BoxDecoration(gradient:LinearGradient(colors:[const Color(0xff10293d),Color.alphaBlend(event.color.withValues(alpha:.72),const Color(0xff10293d))]),border:Border.all(color:enabled?event.accent.withValues(alpha:.65):Colors.transparent)))),
      if(enabled&&event.effect!='none')Positioned.fill(child:IgnorePointer(child:RepaintBoundary(child:_SeasonParticles(effect:event.effect,accent:event.accent,animated:!reduced)))),
      Padding(padding:const EdgeInsets.all(16),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
        Row(children:[Expanded(child:Text(event.greeting.isEmpty?event.title:event.greeting,style:const TextStyle(color:Colors.white,fontSize:20,fontWeight:FontWeight.w800,height:1.2))),const SizedBox(width:8),Icon(event.effect=='snow'?Icons.ac_unit:Icons.auto_awesome,color:event.accent)]),
        const SizedBox(height:7),Text(event.description,style:const TextStyle(color:Color(0xffedf6fc),fontSize:13,height:1.4)),
        const SizedBox(height:8),Align(alignment:Alignment.centerLeft,child:OutlinedButton.icon(onPressed:onToggle,style:OutlinedButton.styleFrom(foregroundColor:Colors.white,side:BorderSide(color:event.accent)),icon:Icon(enabled?Icons.check_circle_outline:Icons.circle_outlined,size:18),label:Text(event.effect=='snow'?'Frost Mode ${enabled?'ON':'OFF'}':'Festive effects ${enabled?'ON':'OFF'}')))
      ]))
    ]));
  }
}
class _SeasonParticles extends StatefulWidget{
  final String effect;final Color accent;final bool animated;
  const _SeasonParticles({super.key,required this.effect,required this.accent,required this.animated});
  @override State<_SeasonParticles> createState()=>_SeasonParticlesState();
}
class _SeasonParticlesState extends State<_SeasonParticles> with SingleTickerProviderStateMixin{
  late final AnimationController controller=AnimationController(vsync:this,duration:const Duration(seconds:16));
  @override void initState(){super.initState();if(widget.animated)controller.repeat();}
  @override void didUpdateWidget(covariant _SeasonParticles old){super.didUpdateWidget(old);if(widget.animated&&!controller.isAnimating){controller.repeat();}else if(!widget.animated){controller.stop();}}
  @override void dispose(){controller.dispose();super.dispose();}
  @override Widget build(BuildContext context)=>CustomPaint(painter:_ParticlePainter(controller,widget.effect,widget.accent));
}
class _ParticlePainter extends CustomPainter{
  final Animation<double> clock;final String effect;final Color accent;
  _ParticlePainter(this.clock,this.effect,this.accent):super(repaint:clock);
  @override void paint(Canvas canvas,Size size){
    final paint=Paint();
    final count=size.height>400?54:22;
    for(var i=0;i<count;i++){
      final x=((i*0.173+.04)%1)*size.width;
      final y=((i*.271+clock.value*(i%3+1))%1)*size.height;
      paint.color=(effect=='snow'?Colors.white:Color.lerp(accent,Colors.white,(i%4)/4)!).withValues(alpha:.42+(i%3)*.14);
      if(effect=='confetti'){canvas.save();canvas.translate(x,y);canvas.rotate(i*math.pi/8+clock.value*math.pi*2);canvas.drawRect(Rect.fromLTWH(0,0,2.5,5),paint);canvas.restore();}
      else {final radius=effect=='glow'?5.0:1.4+(i%3);if(effect=='snow'){canvas.drawCircle(Offset(x,y),radius+0.7,Paint()..color=const Color(0x33315369));}canvas.drawCircle(Offset(x,y),radius,paint);}
    }
  }
  @override bool shouldRepaint(covariant _ParticlePainter old)=>old.effect!=effect||old.accent!=accent;
}
