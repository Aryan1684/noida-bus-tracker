import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:latlong2/latlong.dart';
import 'route_catalogue.dart';

double? _value(dynamic input) {
  final n = double.tryParse('$input');
  return n != null && n.isFinite ? n : null;
}

String _ist(double seconds) {
  final t = DateTime.fromMillisecondsSinceEpoch((seconds * 1000).round(), isUtc:true)
      .add(const Duration(hours:5, minutes:30));
  return "${t.hour % 12 == 0 ? 12 : t.hour % 12}:${t.minute.toString().padLeft(2,'0')} ${t.hour < 12 ? 'AM' : 'PM'}";
}

// Project fixes and platforms onto the same directional polyline, in metres.
class _Road {
  final List<LatLng> path;
  final List<double> chain = [0];
  _Road(this.path) {
    for (int i=1; i<path.length; i++) {
      final x=(path[i].longitude-path[i-1].longitude)*98000;
      final y=(path[i].latitude-path[i-1].latitude)*111000;
      chain.add(chain.last+math.sqrt(x*x+y*y));
    }
  }

  double? along(LatLng point, [double tolerance=75]) {
    double best=tolerance*tolerance;
    double? result;
    for (int i=1; i<path.length; i++) {
      final a=path[i-1], b=path[i];
      final length=chain[i]-chain[i-1];
      if (length<=0) continue;
      final x=(b.longitude-a.longitude)*98000, y=(b.latitude-a.latitude)*111000;
      final u=(point.longitude-a.longitude)*98000, v=(point.latitude-a.latitude)*111000;
      final t=((u*x+v*y)/(length*length)).clamp(0.0,1.0);
      final error=(u-t*x)*(u-t*x)+(v-t*y)*(v-t*y);
      if (error<best) {
        best=error.toDouble();
        result=chain[i-1]+length*t;
      }
    }
    return result;
  }
}

class TripTimeline extends StatefulWidget {
  final Map bus;
  final List<Map<String,dynamic>> routes;
  final Map<String,LatLng> stops;
  final bool moving, stale;
  const TripTimeline({super.key,required this.bus,required this.routes,
    required this.stops,required this.moving,required this.stale});

  @override
  State<TripTimeline> createState()=>_TripTimelineState();
}

class _TripTimelineState extends State<TripTimeline> {
  bool expanded=false, earlier=false;
  Timer? expiry;
  Map? lastMatch;
  static final roads=Expando<_Road>();

  @override
  void dispose() {
    expiry?.cancel();
    super.dispose();
  }

  Widget row(String label,String time,String note,{bool current=false,bool past=false,bool next=false}) {
    final scheme=Theme.of(context).colorScheme;
    final color=current ? scheme.onPrimaryContainer : next ? scheme.primary :
        past ? scheme.onSurfaceVariant : scheme.onSurface;
    return Container(
      constraints:const BoxConstraints(minHeight:44),
      padding:const EdgeInsets.symmetric(horizontal:7,vertical:5),
      decoration:BoxDecoration(borderRadius:BorderRadius.circular(9),
        color:current ? scheme.primaryContainer : null),
      child:Row(children:[
        Icon(current ? Icons.directions_bus : past ? Icons.circle : Icons.circle_outlined,
          size:current ? 17 : 11,color:color),
        const SizedBox(width:7),
        Expanded(flex:3,child:Text(label,style:TextStyle(fontSize:13,color:color,
          fontWeight:current||next ? FontWeight.bold : FontWeight.normal))),
        const SizedBox(width:4),
        Flexible(flex:2,child:Column(crossAxisAlignment:CrossAxisAlignment.end,children:[
          if(time.isNotEmpty) Text(time,textAlign:TextAlign.end,
            style:TextStyle(fontSize:12,color:color,fontWeight:FontWeight.bold)),
          Text(note,textAlign:TextAlign.end,style:TextStyle(fontSize:11,color:color)),
        ])),
      ]),
    );
  }

  List<Widget> timeline() {
    final bus=widget.bus;
    final now=DateTime.now().millisecondsSinceEpoch/1000;
    final anchor=_value(bus['history_server_time'])??now;
    final age=_value(bus['gps_age_seconds']);
    final fix=_value(bus['gps_fix_time'])??(age==null ? null : anchor-age);
    final delayed=widget.stale || bus['snapshot_stale']==true || age==null || age>=120 ||
        fix==null || now-fix>=120 || bus['vehicle_status']=='no_signal';
    expiry?.cancel();
    if (!delayed && fix!=null && fix<=now+120) {
      expiry=Timer(Duration(milliseconds:((fix+120-now)*1000).ceil()),(){
        if(mounted && expanded) setState((){});
      });
    }
    final status=delayed ? 'GPS delayed' : widget.moving ? '' :
        bus['vehicle_status']=='stationary' ? 'Stationary' : 'ETA pending';
    final points=<Map>[];
    if (bus['speed_history'] is List) {
      for (final p in (bus['speed_history'] as List).whereType<Map>()) {
        final t=_value(p['time']);
        if (t!=null && t>=math.max(anchor,now)-5400 && t<(fix??anchor) &&
            _value(p['latitude'])!=null && _value(p['longitude'])!=null) points.add(p);
      }
      points.sort((a,b)=>_value(b['time'])!.compareTo(_value(a['time'])!));
    }
    final stamp=fix==null ? 'Waiting for GPS' : '${delayed?"Last fix":"Bus"} · ${_ist(fix)}';
    List<Widget> fallback()=>[
      for(final p in points.take(5).toList().reversed)
        row(_ist(_value(p['time'])!), '', _value(p['speed'])==null ? 'GPS fix' :
          '${_value(p["speed"])!.round()} km/h',past:true),
      row(stamp,'',status.isEmpty?'Last position':status,current:true),
      const Text('IST · Waiting for a reliable route match.',style:TextStyle(fontSize:11)),
    ];
    final lat=_value(bus['latitude']), lon=_value(bus['longitude']);
    if (fix==null || lat==null || lon==null) return fallback();
    // A parked bus can lose the route label during a refresh. Retain its
    // direction only for a nearby fix on the same trip, without reviving ETAs.
    final old=lastMatch;
    final carry=status.isNotEmpty && old!=null && bus['route_path_id']==null &&
        bus['matched_route_id']==null && (bus['route_id']==null || old['route_id']==bus['route_id']) &&
        fix>=old['time'] && fix-old['time']<=150 &&
        const Distance().as(LengthUnit.Meter,LatLng(lat,lon),old['point'])<=50;
    final evidence=carry && old!=null ? old : bus;
    final assigned=evidence['route_path_id']!=null;
    final pathId=(evidence['route_path_id']??evidence['matched_route_id']??'').toString();
    final confidence=evidence[assigned?'route_confidence':'route_match_confidence'];
    final index=pathId.endsWith('-OUT') ? 0 : pathId.endsWith('-RETURN') ? 1 : -1;
    final id=RouteCatalogue.busRoute({...evidence,'route_path_id':pathId}) ??
        (pathId.startsWith('R2-JEWAR-')?'R2':pathId.startsWith('Y-R26-')?'N-R8':
        pathId.replaceFirst(RegExp(r'-(OUT|RETURN)$'),''));
    final matches=widget.routes.where((r)=>r['id']==id);
    if (matches.isEmpty || index<0 || !['medium','high'].contains('$confidence'.toLowerCase()) ||
        (!carry && bus['enrichment_status']=='pending') || (!assigned && bus['route_id']!=null && bus['route_id']!=id)) {
      return fallback();
    }
    final route=matches.first;
    final paths=route['paths'] as List, dirs=route['directions'] as List? ?? [];
    if (index>=paths.length || index>=dirs.length) return fallback();
    final path=paths[index] as List<LatLng>;
    final road=roads[path]??=_Road(path);
    final pos=road.along(LatLng(lat,lon));
    if(pos==null) return fallback();
    final names=<String>[], offsets=<double>[];
    for(final name in dirs[index]['stops'] as List) {
      final stop=widget.stops[name];
      if(stop==null) return fallback();
      final offset=road.along(stop,250);
      if(offset==null || (offsets.isNotEmpty && offset<offsets.last)) return fallback();
      names.add(name.toString().split(' — ').first);
      offsets.add(offset);
    }
    final next=offsets.indexWhere((v)=>v>=pos-50);
    if(next<0) return fallback();
    if(!carry) {
      lastMatch={'time':fix,'point':LatLng(lat,lon),'route_id':id,
        'route_path_id':pathId,'route_confidence':confidence};
    }
    final passed=<int,double>{};
    double newer=fix, last=pos, metres=0, seconds=0;
    int count=0;
    for(final p in points) {
      final time=_value(p['time'])!, dt=newer-time;
      if(dt<=0) continue;
      if(dt>150) break;
      final previous=road.along(LatLng(_value(p['latitude'])!,_value(p['longitude'])!));
      if(previous==null || last-previous < -60 || last-previous>dt*95/3.6+50) break;
      for(int i=0;i<next;i++) {
        if(previous<=offsets[i] && offsets[i]<last) {
          passed.putIfAbsent(i,()=>newer-dt*(last-offsets[i])/(last-previous));
        }
      }
      if(fix-time<=480) {
        metres=pos-previous;
        seconds=fix-time;
        count++;
      }
      newer=time;
      last=previous;
    }
    final speed=_value(bus['speed'])??0;
    final pace=seconds>0 ? metres*3.6/seconds : 0.0;
    final usable=status.isEmpty && bus['speed_valid']!=false && speed>=3 && speed<=90 &&
        count>=3 && seconds>=60 && metres>=200 && pace>=4 && pace<=75;
    final kmh=.8*pace+.2*speed;
    Widget stop(int i) {
      if(i<next) return row(names[i],passed[i]==null?'':'~${_ist(passed[i]!)}',
        passed[i]==null?'No GPS record':'Passed',past:true);
      final gap=offsets[i]-pos;
      if(gap<=50) return row(names[i],'','Near stop',next:i==next);
      final minutes=usable ? gap*.06/kmh : double.infinity;
      if(minutes>60) return row(names[i],'','ETA unavailable',next:i==next);
      final elapsed=(now-fix)/60;
      if(minutes-elapsed<=1) return row(names[i],'','Due soon',next:i==next);
      return row(names[i],'~${_ist(fix+minutes*60)}',
        '${math.max(1,(minutes*.8-elapsed).floor())}–${math.max(2,(minutes*1.25-elapsed).ceil())} min',next:i==next);
    }
    final gap=offsets[next]-pos;
    return [
      Text('$id · ${names.length-next} stops left',style:const TextStyle(fontWeight:FontWeight.bold)),
      if(next>2) TextButton(onPressed:()=>setState(()=>earlier=!earlier),
        child:Text('${earlier?"−":"+"} Earlier stops (${next-2})')),
      for(int i=earlier?0:math.max(0,next-2);i<next;i++) stop(i),
      row(stamp,'',status.isNotEmpty?status:gap<=50?'Near stop':
        '${(gap/1000).toStringAsFixed(1)} km to next stop',current:true),
      for(int i=next;i<names.length;i++) stop(i),
      const Text('IST · Times estimated from GPS',style:TextStyle(fontSize:11)),
    ];
  }

  @override
  Widget build(BuildContext context)=>Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    TextButton.icon(onPressed:()=>setState(()=>expanded=!expanded),
      icon:Icon(expanded?Icons.expand_less:Icons.expand_more),
      label:Text(expanded?'Hide timeline':'Trip details')),
    if(expanded) ...timeline(),
  ]);
}
