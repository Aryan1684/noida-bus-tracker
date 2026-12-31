import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:noida_bus_tracker/update_reminders.dart';

void main() {
  for (final mode in ['launch', 'daily', 'once', 'reminder', 'off', 'bad']) {
    test('optional popup $mode', () async {
      SharedPreferences.setMockInitialValues({
        'android_optional_notice_seen_2.1.26': true,
      });
      var time = DateTime.utc(2026);
      var count = 0;
      final rules = {
        'frequency': mode,
        'versions': ['2.1.25'],
        'channels': ['website'],
        'minutes': 90,
        'campaign': 1,
      };
      Future<void> run(
        UpdateReminders session, {
        String channel = 'website',
        String installed = '2.1.25',
        bool current = true,
      }) => session.present(
        rules: rules,
        installed: installed,
        channel: channel,
        offered: '2.1.26',
        current: () => current,
        clock: () => time,
        show: () async {
          count++;
        },
      );
      final first = UpdateReminders();
      await run(first, channel: 'phonepe');
      await run(first, installed: '2.1.24');
      await run(first, current: false);
      expect(count, 0);
      await Future.wait([run(first), run(first)]);
      await run(first);
      final enabled = !['off', 'bad'].contains(mode);
      expect(count, enabled ? 1 : 0);
      await run(UpdateReminders());
      expect(
        count,
        mode == 'launch'
            ? 2
            : enabled
            ? 1
            : 0,
      );
      time = time.add(const Duration(minutes: 90));
      await run(UpdateReminders());
      expect(
        count,
        mode == 'launch'
            ? 3
            : mode == 'reminder'
            ? 2
            : enabled
            ? 1
            : 0,
      );
      time = time.add(const Duration(days: 1));
      await run(UpdateReminders());
      expect(
        count,
        {'launch': 4, 'once': 1, 'daily': 2, 'reminder': 3}[mode] ?? 0,
      );
      if (mode == 'launch')
        expect((await SharedPreferences.getInstance()).getKeys().length, 1);
    });
  }
}
