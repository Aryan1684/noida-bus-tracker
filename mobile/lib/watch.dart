import 'dart:convert';
import 'package:flutter/services.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart'
    as local;
import 'package:shared_preferences/shared_preferences.dart';
import 'journey.dart';
import 'mobile_config.dart';

@pragma('vm:entry-point')
void startJourneyTask() => FlutterForegroundTask.setTaskHandler(TripHandler());

class Watch {
  static const key = 'journeyWatch1';
  static Future<Map?> current() async {
    final p = await SharedPreferences.getInstance();
    await p.reload();
    final raw = p.getString(key);
    if (raw == null || !await FlutterForegroundTask.isRunningService)
      return null;
    return jsonDecode(raw) as Map;
  }

  static Future<void> stop() async {
    await (await SharedPreferences.getInstance()).remove(key);
    if (await FlutterForegroundTask.isRunningService)
      await FlutterForegroundTask.stopService();
  }

  static Future<bool> start(
    String from,
    String to,
    String bus,
    bool hindi,
    bool alarm,
    bool saver,
  ) async {
    if (!cfg.enabled('alerts') ||
        await FlutterForegroundTask.requestNotificationPermission() !=
            NotificationPermission.granted)
      return false;
    await stop();
    FlutterForegroundTask.init(
      androidNotificationOptions: AndroidNotificationOptions(
        channelId: 'journey',
        channelName: 'Journey progress',
        onlyAlertOnce: true,
      ),
      iosNotificationOptions: const IOSNotificationOptions(),
      foregroundTaskOptions: ForegroundTaskOptions(
        eventAction: ForegroundTaskEventAction.repeat(
          cfg.seconds(saver ? 'saver' : 'watch') * 1000,
        ),
        autoRunOnBoot: false,
        stopWithTask: false,
        allowWakeLock: !saver,
      ),
    );
    final p = await SharedPreferences.getInstance();
    final session = {
      'from': from,
      'to': to,
      'id': bus,
      'hi': hindi,
      'alarm': alarm,
      'until': DateTime.now()
          .add(const Duration(hours: 2))
          .millisecondsSinceEpoch,
      'vibrate': p.getBool('nearby_alert_vibration') ?? true,
      'sound': p.getBool('nearby_alert_sound') ?? false,
    };
    if (!await p.setString(key, jsonEncode(session))) return false;
    final result = await FlutterForegroundTask.startService(
      serviceId: 471,
      notificationTitle: '$from → $to',
      notificationText: hindi ? 'GPS का इंतज़ार' : 'Waiting for GPS',
      notificationButtons: [
        NotificationButton(id: 'stop', text: hindi ? 'रोकें' : 'Stop'),
      ],
      callback: startJourneyTask,
    );
    if (result is ServiceRequestFailure) {
      await p.remove(key);
      return false;
    }
    return true;
  }
}

class TripHandler extends TaskHandler {
  final notifications = local.FlutterLocalNotificationsPlugin();
  List<Line> lines = [];
  bool busy = false, ended = false;
  String token = '';
  @override
  Future<void> onStart(DateTime time, TaskStarter starter) async {
    await MobileConfig.restore();
    final p = await SharedPreferences.getInstance();
    token = p.getString(Watch.key) ?? '';
    if (token.isEmpty || !cfg.enabled('alerts')) {
      await Watch.stop();
      return;
    }
    final session = jsonDecode(token);
    lines = linesFrom(
      p.getString('routeCatalogue') ??
          await rootBundle.loadString('assets/noida-network.json'),
    ).where((l) => l.serves(session['from'], session['to'])).toList();
    await notifications.initialize(
      const local.InitializationSettings(
        android: local.AndroidInitializationSettings('ic_bus_splash'),
      ),
    );
    await poll();
  }

  @override
  void onRepeatEvent(DateTime time) {
    poll();
  }

  @override
  Future<void> onDestroy(DateTime time, bool isTimeout) async {
    ended = true;
  }

  @override
  void onNotificationButtonPressed(String id) {
    if (id == 'stop') {
      ended = true;
      Watch.stop();
    }
  }

  DateTime? lastConfigRead;
  Future<void> poll() async {
    if (busy || ended || token.isEmpty) return;
    busy = true;
    final data = jsonDecode(token);
    final String from = data['from'], to = data['to'], id = data['id'];
    final bool hi = data['hi'], alarm = data['alarm'];
    String status = hi
        ? 'ताज़ा GPS का इंतज़ार'
        : 'Waiting for a fresh matching fix';
    try {
      if (DateTime.now().millisecondsSinceEpoch >= data['until']) {
        await Watch.stop();
        return;
      }
      if (lastConfigRead == null ||
          DateTime.now().difference(lastConfigRead!) >=
              cfg.interval('config')) {
        await MobileConfig.refresh();
        lastConfigRead = DateTime.now();
      }
      if (!cfg.enabled('alerts') || cfg.maintenanceAt(DateTime.now()) != null) {
        await Watch.stop();
        return;
      }
      final arrivalsNow = await arrivals(lines, from, to);
      final p = await SharedPreferences.getInstance();
      await p.reload();
      if (ended || p.getString(Watch.key) != token) return;
      for (final a in arrivalsNow) {
        final bus = a.bus['bus_id'];
        if (id.isNotEmpty && bus != id) continue;
        if (!live(a.bus)) continue;
        if (a.confident) {
          final next = a.bus['likely_next_stop'];
          if (alarm && next != null)
            status = hi
                ? '$bus · संभावित अगला स्टॉप $next'
                : '$bus · Likely next stop $next';
          if (!alarm && a.minutes != null)
            status = hi
                ? '$bus · संभावित ~${a.minutes} मिनट'
                : '$bus · Likely ~${a.minutes} min';
        }
        if (alarm ? !a.oneBefore(to) : !a.canAlert) continue;
        final bool sound = data['sound'], vibrate = data['vibrate'];
        final body = alarm
            ? (hi
                  ? 'अगला स्टॉप $to हो सकता है। उतरने की तैयारी करें।'
                  : 'Likely next stop $to. Get ready to alight.')
            : (hi
                  ? '$from पर संभावित आगमन ~${a.minutes} मिनट में'
                  : 'Likely at $from in ~${a.minutes} min');
        await notifications.show(
          472,
          '$bus → $to',
          body,
          local.NotificationDetails(
            android: local.AndroidNotificationDetails(
              'boarding-$sound-$vibrate',
              'Journey reminders',
              importance: local.Importance.high,
              priority: local.Priority.high,
              playSound: sound,
              enableVibration: vibrate,
              visibility: local.NotificationVisibility.public,
            ),
          ),
        );
        await Watch.stop();
        return;
      }
    } catch (_) {
      status = hi
          ? 'GPS उपलब्ध नहीं · अनुमान रुके हैं'
          : 'GPS unavailable · estimates paused';
    } finally {
      busy = false;
    }
    if (!ended)
      await FlutterForegroundTask.updateService(notificationText: status);
  }
}
