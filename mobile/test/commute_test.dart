import 'dart:async';
import 'package:noida_bus_tracker/nearby_card.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:noida_bus_tracker/verified.dart';
import 'dart:io';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:noida_bus_tracker/commute.dart';
import 'package:noida_bus_tracker/journey.dart';
import 'package:noida_bus_tracker/mobile_config.dart';
import 'package:shared_preferences/shared_preferences.dart';

final network = File(
  '../frontend/assets/noida-network.json',
).readAsStringSync();
final road = Line(
  'R4',
  0,
  [const LatLng(28, 77), const LatLng(28, 77.15)],
  ['A', 'B', 'C'],
  [const LatLng(28, 77.05), const LatLng(28, 77.07), const LatLng(28, 77.09)],
);
Bus fix(double x) => {
  'bus_id': 'DEMO',
  'latitude': 28,
  'longitude': 77 + x,
  'route_path_id': 'R4-OUT',
  'route_id': 'R4',
  'movement_status': 'moving',
  'speed': 30,
  'gps_heading': 90,
  'gps_fix_time': 5000,
  'route_confidence': 'High',
  'destination_confidence': 'Medium',
  'enrichment_status': 'complete',
  'speed_history': [
    for (int i = 1; i <= 3; i++)
      {'latitude': 28, 'longitude': 77 + x - i * .005, 'time': 5000 - 60 * i},
  ],
};
Map<String, dynamic> sampleConfig() => {
  'schema': 1,
  'revision': 1,
  'seconds': MobileConfig.defaults,
  'features': {'types': true},
  'verified': {},
  'urls': {
    for (final k in MobileConfig.keys)
      k: k == 'tiles'
          ? 'https://demo.invalid/{z}/{x}/{y}'
          : k == 'fleetOrigin'
          ? 'https://demo.invalid'
          : 'https://demo.invalid/$k',
  },
};
void main() {
  test('planner uses boarding stop during website sleep only',()async{
    config.value=MobileConfig.parse(jsonEncode(sampleConfig()));
    addTearDown(()=>config.value=MobileConfig.offline());
    for(final kind in ['sleep','maintenance','update']){
      var reads=0;
      final client=MockClient((request)async{
        reads++;
        if(reads==1)return http.Response(jsonEncode({'maintenance':true,'kind':kind}),503);
        expect(request.url.path,'/nearby');
        expect(request.url.queryParameters['lat'],'28.00000');
        expect(request.url.queryParameters['lon'],'77.05000');
        return http.Response('{"feed_state":"available","buses":[]}',200);
      });
      final result=arrivals([road],'A','C',client:client);
      if(kind=='sleep'){expect(await result,isEmpty);expect(reads,2);}
      else{await expectLater(result,throwsFormatException);expect(reads,1);}
    }
  });
  testWidgets('Nearby labels the next stop ETA and hides estimates for stale fixes', (tester) async {
    final data=sampleConfig()..['fleetTypes']={'DEMO':'double'};
    config.value=MobileConfig.parse(jsonEncode(data));
    addTearDown(()=>config.value=MobileConfig.offline());
    Future<void> show(int age,String status) async {
      final bus=fix(.018)..addAll({'gps_fix_time':DateTime.now().millisecondsSinceEpoch~/1000-age,
        'eta_status':status,'eta_minutes':7,'nearby_place':'Dadri','likely_next_stop':'Advant','distance_km':.48});
      await tester.pumpWidget(MaterialApp(home:Scaffold(body:SizedBox(width:292,child:NearbyCard(
        bus:bus,saved:false,following:false,save:(){},follow:(){})))));
    }
    await show(10,'estimated');
    expect(find.text('Double-decker'),findsOneWidget);
    expect(find.text('Dadri'),findsOneWidget); expect(find.text('Advant'),findsOneWidget); expect(find.text('~7 min'),findsOneWidget);
    await show(5,'arriving');
    expect(find.text('Arriving'),findsOneWidget);
    await show(125,'estimated');
    expect(find.textContaining('~7 min'),findsNothing);
    expect(tester.takeException(),isNull);
  });
  test('verified fares and last departures are leg specific and expire', () {
    final now = DateTime.utc(2030, 1, 1, 10);
    final record = {
      'from': 'A',
      'to': 'C',
      'route': 'R4',
      'inr': 42,
      'at': '2030-01-01T10:20:00Z',
      'until': '2030-01-01T11:00:00Z',
      'source': 'https://demo.invalid',
      'verified': true,
    };
    final data = sampleConfig();
    data['features'] = {'fares': true, 'lastBus': true};
    data['verified'] = {
      'fares': [record],
      'lastBus': [record],
    };
    config.value = MobileConfig.parse(jsonEncode(data));
    addTearDown(() => config.value = MobileConfig.offline());
    expect(fare('R4', 'A', 'C', now), 42);
    expect(fare('R4', 'C', 'A', now), null);
    expect(fare('R4', 'A', 'C', now.add(const Duration(hours: 1))), null);
    expect(lastBus('R4', 'A', 'C', now)?.hour, 15);
    expect(lastBus('R4', 'A', 'C', now.add(const Duration(minutes: 30))), null);
  });
  test('diversion requires sustained off-road evidence', () {
    final bus = fix(.018);
    bus['latitude'] = 28.01;
    expect(possibleDiversion([road], bus, 5000), false);
    for (final p in bus['speed_history']) {
      p['latitude'] = 28.01;
    }
    expect(possibleDiversion([road], bus, 5000), true);
    expect(possibleDiversion([road], bus, 5500), false);
  });
  test(
    'slow, disconnected, redirected and stale feeds withhold predictions',
    () async {
      config.value = MobileConfig.parse(jsonEncode(sampleConfig()));
      addTearDown(() => config.value = MobileConfig.offline());
      for (final mock in <MockClient>[
        MockClient((_) => Completer<http.Response>().future),
        MockClient((_) async => throw const SocketException('offline')),
        MockClient((_) async => http.Response('', 302)),
        MockClient(
          (_) async =>
              http.Response('{"feed_state":"expired","buses":[]}', 200),
        ),
      ]) {
        await expectLater(
          arrivals(
            [road],
            'A',
            'C',
            client: mock,
            timeout: const Duration(milliseconds: 50),
          ),
          throwsA(
            anyOf(
              isA<TimeoutException>(),
              isA<SocketException>(),
              isA<FormatException>(),
            ),
          ),
        );
      }
    },
  );
  test('walking time and type require data', () {
    expect(leaveIn(null, 4), null);
    expect(leaveIn(8, 5), 3);
    expect(leaveIn(7, 7), 0);
    expect(leaveIn(5, 7), -2);
    addTearDown(() => config.value = MobileConfig.offline());
    final sample = sampleConfig();
    final row = {
      'id': 'DEMO',
      'type': 'double',
      'verified': true,
      'source': 'https://demo.invalid',
      'until': '2099-01-01T00:00:00Z',
    };
    sample['verified'] = {
      'types': [row],
    };
    config.value = MobileConfig.parse(jsonEncode(sample));
    expect(vehicleType('DEMO'), 'double');
    expect(vehicleType('NO-DATA'), 'unknown');
    row['verified'] = false;
    config.value = MobileConfig.parse(jsonEncode(sample));
    expect(vehicleType('DEMO'), 'unknown');
  });
  test('ordered directional search on bundled catalogue', () {
    final list = linesFrom(network);
    expect(list.length, 16);
    final out = list.firstWhere((l) => l.id == 'Expressway');
    expect(out.serves('Botanical Garden', 'Pari Chowk Gol Chakkar'), true);
    expect(out.serves('Pari Chowk Gol Chakkar', 'Botanical Garden'), false);
  });
  test('unassigned recent forward fixes are visible without triggering alerts',(){
    final bus=fix(.018)..remove('route_id')..remove('route_path_id');
    bus['enrichment_status']='pending';
    final match=measure(road,bus,'A','C',5000);
    expect(match,isNotNull);
    expect(match!.canAlert,false);
    expect(measure(road,{...bus,'gps_heading':270},'A','C',5000),isNull);
    expect(measure(road,{...bus,'speed_history':[]},'A','C',5000),isNull);
    expect(measure(road,bus,'A','C',5300),isNull);
    expect(measure(road,fix(.05),'A','C',5000)!.remaining,0);
    expect(measure(road,fix(.07),'A','C',5000)!.remaining,isNegative);
  });
  test('simple planner uses GPS progress even when motion is pending',(){
    final b=fix(.018)..['movement_status']='unknown';
    final a=measure(road,b,'A','C',5000)!;
    expect(a.minutes,7);
    expect(a.canAlert,false);
    expect(measure(road,fix(.048),'A','C',5000)!.minutes,2);
    expect(measure(road,fix(.055),'A','C',5000)!.minutes,isNull);
    expect(measure(road,{...b,'speed':0,'speed_history':[]},'A','C',5000)!.minutes,isNull);
  });
  test('approaching bus inside window only', () {
    Arrival? match(Bus value) => measure(road, value, 'A', 'C', 5000);
    final bus = fix(.018);
    expect(match(bus)!.canAlert, true);
    expect(match(fix(.051))!.canAlert, false);
    expect(match(fix(.047))!.canAlert, false);
    expect(match(fix(.072))!.oneBefore('C'), true);
    expect(match(fix(.065))!.oneBefore('C'), false);
    for (final change in [
      {'destination_confidence': 'Unknown'},
      {'route_id': 'R5'},
      {'gps_heading': 270},
      {'route_path_id': 'R4-RETURN'},
      {'is_stale': true},
      {'gps_age_seconds': 120},
      {'speed_history': []},
      {'enrichment_status': 'pending'},
      {'route_source': 'early_gps'},
      {'speed': 0},
      {'gps_heading': null},
      {'route_confidence': 'low'},
    ]) {
      expect(
        match({...bus, ...change})?.canAlert ?? false,
        false,
        reason: '$change',
      );
    }
    expect(measure(road, bus, 'A', 'D', 5000), null);
  });
  test('reject malformed, incomplete and non-HTTPS configs', () {
    final good = {
      'schema': 1,
      'revision': 3,
      'seconds': MobileConfig.defaults,
      'features': {'voice': true},
      'verified': {},
      'urls': {
        for (final k in MobileConfig.keys)
          k: k == 'tiles'
              ? 'https://demo.invalid/{z}/{x}/{y}'
              : k == 'fleetOrigin'
              ? 'https://demo.invalid'
              : 'https://test.invalid/$k',
      },
    };
    expect(MobileConfig.parse(jsonEncode(good)).enabled('voice'), true);
    for (final invalid in [
      {'schema': 2},
      {'seconds': {}},
      {
        'features': {'voice': 'yes'},
      },
      {
        'urls': {...good['urls'] as Map, 'nearby': 'http://test.invalid'},
      },
      {'urls': {}},
    ]) {
      expect(
        () => MobileConfig.parse(jsonEncode({...good, ...invalid})),
        throwsFormatException,
      );
    }
    expect(secure('https://user:pwd@example.com'), false);
    expect(MobileConfig.offline().enabled('fares'), false);
  });
  testWidgets(
    'compact card keeps actions and no fake ETA under reduced motion',
    (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: MediaQuery(
              data: const MediaQueryData(
                disableAnimations: true,
                textScaler: TextScaler.linear(1.3),
              ),
              child: SizedBox(
                width: 300,
                child: RideCard(
                  bus: fix(.018),
                  saved: false,
                  save: () {},
                  alert: () {},
                  track: () {},
                ),
              ),
            ),
          ),
        ),
      );
      expect(find.text('ETA —'), findsOneWidget);
      expect(find.text('Track'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets('offline trip search and reverse without network', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues({
      'board': 'Botanical Garden',
      'alight': 'Pari Chowk Gol Chakkar',
    });
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SizedBox(
            width: 320,
            child: Commute(
              lines: linesFrom(network),
              saved: {},
              save: (_) {},
              track: (_) {},
              overlay: (_) {},
              active: true,
              saver: false,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.drag(find.byType(ListView).first, const Offset(0, -160));
    await tester.pumpAndSettle();
    expect(find.textContaining('Offline'), findsOneWidget);
    await tester.drag(find.byType(ListView).first, const Offset(0, 240));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Return journey'));
    await tester.pumpAndSettle();
    expect(
      (await SharedPreferences.getInstance()).getString('board'),
      'Pari Chowk Gol Chakkar',
    );
    expect(tester.takeException(), isNull);
  });
}
