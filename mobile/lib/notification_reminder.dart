import 'package:flutter/material.dart';
import 'mobile_config.dart';
import 'package:flutter/services.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:shared_preferences/shared_preferences.dart';

class NotificationReminder {
  static const channel = MethodChannel('noidabus/notifications');
  static const last = 'service_prompt_last_ms';
  static const statusKey = 'service_prompt_status';
  static const interval = Duration(days: 14);
  bool _busy = false;
  String? status;
  static Future<void> settings() async {
    await channel.invokeMethod<void>('settings');
  }

  static bool due(int? previous, int now) =>
      previous == null || now - previous >= interval.inMilliseconds;
  Future<void> check(
    BuildContext context,
    bool hindi,
    ValueChanged<String> report, {
    DateTime? now,
  }) async {
    if (_busy) return;
    _busy = true;
    try {
      final prefs = await SharedPreferences.getInstance();
      Future<void> record(String state) async {
        final changed = status != state;
        status = state;
        await prefs.setString(statusKey, state);
        if (changed && context.mounted) report(state);
      }

      if (await channel.invokeMethod<bool>(
            'enabled',
            cfg.data['firebase_android_client_key'],
          ) ==
          true) {
        await record('allowed');
        return;
      }
      final previous = prefs.getString(statusKey);
      await record(previous == 'allowed' ? 'revoked' : previous ?? 'unasked');
      final stamp = (now ?? DateTime.now()).millisecondsSinceEpoch;
      if (previous == 'allowed') {
        await prefs.setInt(last, stamp);
        return;
      }
      if (!due(prefs.getInt(last), stamp) ||
          !context.mounted ||
          ModalRoute.of(context)?.isCurrent != true)
        return;
      String t(String en, String hi) => hindi ? hi : en;
      final accept = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
          icon: const Icon(Icons.notifications_active_outlined),
          title: Text(t('Get bus alerts?', 'बस की सूचनाएँ पाएँ?')),
          content: Text(
            t(
              'Get trip reminders, service changes and app updates. You can track buses either way.',
              'सफ़र के रिमाइंडर, सेवा में बदलाव और ऐप अपडेट की जानकारी पाएँ। बिना अनुमति के भी बस ट्रैक कर सकते हैं।',
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(c, false),
              child: Text(t('Not now', 'अभी नहीं')),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(c, true),
              child: Text(t('Allow notifications', 'सूचनाएँ चालू करें')),
            ),
          ],
        ),
      );
      await prefs.setInt(last, stamp);
      if (accept != true) {
        await record('later');
        return;
      }
      if (!context.mounted) return;
      await FlutterForegroundTask.requestNotificationPermission();
      if (await channel.invokeMethod<bool>(
            'enabled',
            cfg.data['firebase_android_client_key'],
          ) ==
          true) {
        await record('allowed');
        return;
      }
      await record('denied');
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              t(
                'Alerts are off. Tracking still works.',
                'सूचनाएँ बंद हैं। ट्रैकिंग चालू रहेगी।',
              ),
            ),
            action: SnackBarAction(
              label: t('Settings', 'सेटिंग्स'),
              onPressed: settings,
            ),
          ),
        );
      }
    } on Exception {
      /* Tracking remains available if Android services fail. */
    } finally {
      _busy = false;
    }
  }
}
