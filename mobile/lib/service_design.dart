import 'package:flutter/material.dart';
import 'mobile_config.dart';

/// Data only. An appearance document never supplies a destination or a policy.
class ServiceDesign {
  final Map data;
  final bool hindi;
  ServiceDesign(this.data,this.hindi);
  factory ServiceDesign.of(BuildContext context,String page){
    final pages=cfg.data['pages'];
    final raw=pages is Map?pages[page]:null;
    return ServiceDesign(raw is Map?raw:const {}, Localizations.localeOf(context).languageCode=='hi');
  }
  String text(String key,String fallback,{int limit=72}){
    final value=data[hindi?'${key}Hi':key];
    if(value is! String||value.trim().isEmpty||value.length>limit||RegExp(r'[\x00-\x1f\u202a-\u202e\u2066-\u2069]').hasMatch(value))return fallback;
    return value.trim();
  }
  Color get accent{
    final raw=data['accent'];
    return raw is String&&RegExp(r'^#[a-fA-F0-9]{6}$').hasMatch(raw)?
      Color(0xff000000|int.parse(raw.substring(1),radix:16)):const Color(0xff00695c);
  }
  Color get ink=>accent.computeLuminance()>.179?Colors.black:Colors.white;
  double get radius=>switch(data['shape']){'square'=>8,'round'=>30,_=>18};
  double get padding=>data['layout']=='compact'?14:24;
  IconData icon(IconData fallback)=>switch(data['icon']){
    'bus'=>Icons.directions_bus_rounded,'repair'=>Icons.construction_rounded,
    'update'=>Icons.system_update_rounded,'clock'=>Icons.schedule_rounded,
    'shield'=>Icons.verified_user_rounded,_=>fallback};
  ButtonStyle get button=>FilledButton.styleFrom(backgroundColor:accent,foregroundColor:ink,
    shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(radius)),
    minimumSize:const Size(0,50));
  Widget badge(IconData fallback)=>Center(child:Container(
    decoration:BoxDecoration(color:accent,borderRadius:BorderRadius.circular(radius)),
    padding:EdgeInsets.all(padding*.78),child:Icon(icon(fallback),color:ink,size:36)));
}
