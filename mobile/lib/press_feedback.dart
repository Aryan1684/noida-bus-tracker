import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart';

bool tapVibration=true;
final _last=Stopwatch();
Future<void> pulseTap({bool error=false}) async {
  if(!tapVibration||(!error&&_last.isRunning&&_last.elapsedMilliseconds<90))return;
  _last..reset()..start();
  try{
    if(error){await HapticFeedback.mediumImpact();}else{await HapticFeedback.selectionClick();}
  }catch(_){}
}

/// Observe controls without joining the gesture arena. Scrolls and zooms
/// cancel the tap, and the feedback layer can never catch a touch.
class PressFeedback extends StatefulWidget {
  const PressFeedback({super.key,required this.child});
  final Widget child;
  @override State<PressFeedback> createState()=>_PressFeedbackState();
}
class _PressFeedbackState extends State<PressFeedback> with SingleTickerProviderStateMixin {
  late final clock=AnimationController(vsync:this,duration:const Duration(milliseconds:235),value:1);
  PointerDownEvent? down;
  Offset position=Offset.zero;
  void cancel(){down=null;clock.value=1;}
  void begin(PointerDownEvent e){
    if(down!=null){cancel();return;}
    if(e.buttons!=kPrimaryButton)return;
    final hit=HitTestResult();
    RendererBinding.instance.hitTestInView(hit,e.position,e.viewId);
    final controls=hit.path.map((e)=>e.target);
    if(!controls.any((r)=>r is RenderSemanticsGestureHandler&&r.onTap!=null||
      r is RenderSemanticsAnnotations&&r.properties.onTap!=null&&r.properties.enabled!=false))return;
    down=e;
    position=e.localPosition;
    if(!MediaQuery.disableAnimationsOf(context))clock.forward(from:0);
  }
  @override void dispose(){clock.dispose();super.dispose();}
  @override Widget build(BuildContext context)=>Listener(
    onPointerDown:begin,onPointerCancel:(_)=>cancel(),
    onPointerMove:(e){if(e.pointer==down?.pointer&&(e.position-down!.position).distance>kTouchSlop)cancel();},
    onPointerUp:(e){
      if(e.pointer!=down?.pointer)return;
      if(e.timeStamp-down!.timeStamp<kLongPressTimeout&&(e.position-down!.position).distance<=kTouchSlop){
        pulseTap();
      }
      down=null;
    },
    child:Stack(fit:StackFit.expand,children:[widget.child,
      IgnorePointer(child:AnimatedBuilder(animation:clock,builder:(context,_){
        if(clock.isCompleted)return const SizedBox.shrink();
        final v=Curves.easeOutCubic.transform(clock.value);
        final color=Theme.of(context).colorScheme.primary;
        return Stack(children:[Positioned(left:position.dx-25,top:position.dy-25,width:50,height:50,
          child:Transform.scale(scale:.36+.64*v,child:DecoratedBox(key:const ValueKey('tap-pulse'),
            decoration:BoxDecoration(shape:BoxShape.circle,color:color.withValues(alpha:.2*(1-v)),
              border:Border.all(color:color.withValues(alpha:.58*(1-clock.value)),width:2),
              boxShadow:[BoxShadow(color:Colors.white.withValues(alpha:.27*(1-v)),blurRadius:3)]))))]);
      }))
    ]));
}
