import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:noida_bus_tracker/mobile_config.dart';
import 'package:noida_bus_tracker/press_feedback.dart';
import 'package:noida_bus_tracker/service_design.dart';
import 'package:noida_bus_tracker/update_gate.dart';

void main(){
  testWidgets('tap pulse starts on down, cancels on scroll and leaves tap intact',(t)async{
    var taps=0;
    await t.pumpWidget(MaterialApp(builder:(_,child)=>PressFeedback(child:child!),home:Scaffold(body:Center(child:FilledButton(onPressed:()=>taps++,child:const Text('Go'))))));
    final press=await t.startGesture(t.getCenter(find.text('Go')));
    await t.pump(const Duration(milliseconds:25));
    expect(find.byKey(const ValueKey('tap-pulse')),findsOneWidget);
    await press.moveBy(const Offset(0,65));
    await t.pump();
    expect(find.byKey(const ValueKey('tap-pulse')),findsNothing);
    await press.cancel();
    await t.tap(find.text('Go'));await t.pumpAndSettle();
    expect(taps,1);
  });
  test('remote defaults, invalid colors, guide version and bounded labels',(){
    final cfg=MobileConfig.parse(File('../Backend/mobile-config.json').readAsStringSync());
    expect(cfg.downloadKey('2.1.15'),'android-update.html');
    expect(cfg.downloadKey('2.1.20'),'download');
    final style=ServiceDesign({'title':'X'*90,'accent':'blue','actionHi':'बदलें'},true);
    expect(style.text('action','Download'),'बदलें');
    expect(style.accent,const Color(0xff00695c));
    expect(ServiceDesign(style.data,false).text('title','safe'),'safe');
  });
  testWidgets('remote required appearance preserves gate and fixed action',(t)async{
    final doc=MobileConfig.parse(File('../Backend/mobile-config.json').readAsStringSync());
    doc.data['pages']['required']['title']='Custom release';
    config.value=doc;addTearDown(()=>config.value=MobileConfig.offline());
    var taps=0;
    await t.pumpWidget(MaterialApp(home:RequiredUpdateNotice(minimum:'2.1.21',onUpdate:()=>taps++,onClose:(){})));
    expect(find.text('Custom release'),findsOneWidget);
    expect(find.text('Update to version 2.1.21 or later'),findsOneWidget);
    await t.binding.handlePopRoute();await t.pumpAndSettle();
    final button=find.byKey(const Key('direct-update'));
    await t.ensureVisible(button);await t.tap(button);
    expect(taps,1);
  });
}
