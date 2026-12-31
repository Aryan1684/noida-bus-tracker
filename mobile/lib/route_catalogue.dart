import 'dart:convert';
import 'dart:math' as math;
import 'package:latlong2/latlong.dart';
import 'package:flutter/material.dart';

/// Native view of the same network catalogue used by the Fleet Map.
/// Geometry remains in longitude/latitude order in JSON and is converted once.
class RouteCatalogue {
  final List<Map<String,dynamic>> routes;
  final Map<String,LatLng> stops;
  final Map<String,LatLng> timelineStops;
  const RouteCatalogue(this.routes,this.stops,[this.timelineStops=const {}]);

  factory RouteCatalogue.parse(String source) {
    final data=jsonDecode(source) as Map<String,dynamic>;
    final active=List<Map<String,dynamic>>.from(data['routes'] as List)
        .where((r)=>(r['paths'] as List).any((p)=>(p as List).length>1)).toList();
    final ids=active.map((r)=>r['id']).toSet();
    final primary=active.where((r)=>r['aliasOf']==null || !ids.contains(r['aliasOf'])).toList();
    LatLng point(dynamic pair)=>LatLng((pair[1] as num).toDouble(),(pair[0] as num).toDouble());
    final served=<String>{};
    final segments=<List<LatLng>>[];
    for(final route in active) {
      served.addAll(List<String>.from(route['stops'] as List));
      for(final direction in (route['directions'] as List? ?? [])) {
        served.addAll(List<String>.from(direction['stops'] as List));
      }
      final paths=<List<LatLng>>[
        for(final path in route['paths'] as List)
          if((path as List).length>1) [for(final pair in path) point(pair)],
      ];
      route['paths']=paths;
      for(final path in paths) {
        for(var i=1;i<path.length;i++) {segments.add([path[i-1],path[i]]);}
      }
    }
    bool nearRoad(LatLng p) {
      final scale=111190*math.cos(p.latitude*math.pi/180);
      for(final segment in segments) {
        final a=segment[0], b=segment[1];
        final x=(b.longitude-a.longitude)*scale,y=(b.latitude-a.latitude)*111190;
        final u=(p.longitude-a.longitude)*scale,v=(p.latitude-a.latitude)*111190;
        final denominator=x*x+y*y;
        final t=denominator==0?0.0:((u*x+v*y)/denominator).clamp(0.0,1.0);
        if(math.sqrt(math.pow(u-t*x,2)+math.pow(v-t*y,2))<=25) return true;
      }
      return false;
    }
    final pins=<String,LatLng>{};
    for(final entry in (data['stops'] as Map<String,dynamic>).entries) {
      if(!served.contains(entry.key)) continue;
      final p=point(entry.value);
      if(nearRoad(p)) pins[entry.key]=p;
    }
    final platforms=(data['stops'] as Map<String,dynamic>).map((key,value)=>MapEntry(key,point(value)));
    return RouteCatalogue(primary,pins,platforms);
  }

  static String? busRoute(dynamic bus) {
    final path=bus['route_path_id']?.toString()??'';
    if(path.startsWith('N-R02-ADVANT')) return 'Expressway';
    if(path.startsWith('N-R01')) return 'R1';
    if(path.startsWith('N-R03-PHASE2')) return 'R3';
    if(path.startsWith('VIJAY-NAGAR')) return 'Via Vijay Nagar';
    if(path.startsWith('GR01-AIRPORT')) return null;
    final id=bus['route_id']?.toString().trim();
    if(id==null||id.isEmpty||id.toLowerCase()=='null') return null;
    if(id=='R01'||id=='Ek Murti') return 'R1';
    if(id=='Y-R26') return 'N-R8';
    return id;
  }

  static Color color(Map<String,dynamic> route) {
    final hex=route['color']?.toString()??'';
    if(RegExp(r'^#[0-9a-fA-F]{6}$').hasMatch(hex)) {
      return Color(0xff000000 | int.parse(hex.substring(1),radix:16));
    }
    // Old cached catalogues may predate the shared colour field.
    return const {'R1':Color(0xff7c3aed),'R2':Color(0xfff97316),'R3':Color(0xff0891b2),
      'R4':Color(0xff92400e),'R5':Color(0xffdb2777),'Expressway':Color(0xff16a34a),
      'Via Vijay Nagar':Color(0xffdc2626),'N-R8':Color(0xff0f766e),'Ek Murti':Color(0xff7c3aed),
      'Y-R26':Color(0xff0f766e)}[route['id']]??const Color(0xffe85d26);
  }
}
