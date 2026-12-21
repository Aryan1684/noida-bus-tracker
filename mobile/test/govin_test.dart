import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:noida_bus_tracker/update_gate.dart';
import 'package:noida_bus_tracker/usage_gate.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  const entry = {
    'listing_url': 'https://apps.gov.in/example/listing',
    'published_version': '2.1.19',
    'minimum_version': '2.1.17',
    'announce': true,
  };

  test('unpublished or unrelated releases cannot impose a minimum', () {
    expect(GovInPolicy.parse(null), isNull);
    expect(GovInPolicy.parse({'play_url': 'https://play.google.com/'}), isNull);
    for (final url in [null, 'https://apps.gov.in/', 'http://apps.gov.in/x',
      'https://apps.gov.in.evil.example/x', 'https://other@apps.gov.in/x',
      'https://apps.gov.in:8080/x', 'https://apps.gov.in/x.apk',
      'https://noidabus.netlify.app/downloads/noida-bus-tracker-install.apk']) {
      expect(GovInPolicy.parse({...entry, 'listing_url': url}), isNull);
    }
    for (final min in ['2.1.20', 'invalid', '02.1.8', null]) {
      expect(GovInPolicy.parse({...entry, 'minimum_version': min}), isNull);
    }
  });

  test('store notices require opt-in, an available update and a supported version', () {
    final policy = GovInPolicy.parse(entry)!;
    expect(policy.shouldAnnounce('2.1.16'), isFalse);
    expect(policy.shouldAnnounce('2.1.17'), isTrue);
    expect(policy.shouldAnnounce('2.1.19'), isFalse);
    expect(GovInPolicy.parse({...entry, 'announce': false})!.shouldAnnounce('2.1.17'), isFalse);
  });

  if (!govInDistribution) return;
  testWidgets('Gov.in update offers only its own listing', (tester) async {
    expect(storeDistribution, isTrue);
    await tester.pumpWidget(MaterialApp(home: RequiredUpdateNotice(
      minimum: '2.1.17', onUpdate: () {}, onClose: () {},
      channels: UpdateChannels(govIn: GovInPolicy.parse(entry)),
    )));
    expect(find.byKey(const Key('direct-update')), findsNothing);
    expect(find.byKey(const Key('play-update')), findsNothing);
    expect(find.byKey(const Key('phonepe-update')), findsNothing);
    expect(tester.widget<OutlinedButton>(find.byKey(const Key('govin-update'))).onPressed, isNotNull);
  });

  testWidgets('riders can read the privacy notice before agreeing', (tester) async {
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(const MaterialApp(home: UsageGate(child: Text('Ready'))));
    await tester.pumpAndSettle();
    expect(find.textContaining('Independent community tracker'), findsOneWidget);
    expect(find.text('Read privacy notice'), findsOneWidget);
    expect(find.text('Ready'), findsNothing);
    await tester.ensureVisible(find.text('Agree and continue'));
    await tester.tap(find.text('Agree and continue'));
    await tester.pumpAndSettle();
    expect(find.text('Ready'), findsOneWidget);
  });
}
