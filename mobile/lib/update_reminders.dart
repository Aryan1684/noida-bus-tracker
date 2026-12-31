import 'package:shared_preferences/shared_preferences.dart';

/// A launch lasts for this app process. Resuming from the installer, a
/// permission sheet or a config refresh cannot stack dialogs.
final updateReminders = UpdateReminders();

class UpdateReminders {
  bool _shown = false;
  Future<void> present({
    required Object? rules,
    required String installed,
    required String channel,
    required String offered,
    required bool Function() current,
    required Future<void> Function() show,
    DateTime Function()? clock,
  }) async {
    if (_shown || rules is! Map) return;
    final mode = rules['frequency'];
    if (!const {'launch', 'once', 'daily', 'reminder'}.contains(mode)) return;
    final targets = rules['versions'];
    final channels = rules['channels'];
    if (targets is! List ||
        channels is! List ||
        !channels.contains(channel) ||
        (targets.isNotEmpty && !targets.contains(installed)))
      return;
    final delay = mode == 'daily' ? 1440 : rules['minutes'];
    if (mode == 'reminder' && (delay is! int || delay < 1 || delay > 525600))
      return;
    final now = clock ?? DateTime.now;
    final key = 'notice_v2_${channel}_${offered}_${rules['campaign'] ?? 0}';
    SharedPreferences? prefs;
    if (mode != 'launch') {
      prefs = await SharedPreferences.getInstance();
      final last = prefs.getInt(key);
      if (last != null &&
          (mode == 'once' ||
              (last <= now().millisecondsSinceEpoch &&
                  now().millisecondsSinceEpoch - last < delay * 60000)))
        return;
    }
    if (_shown || !current()) return;
    _shown = true;
    await show();
    if (prefs != null) await prefs.setInt(key, now().millisecondsSinceEpoch);
  }
}
