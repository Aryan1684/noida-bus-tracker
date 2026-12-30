import 'dart:convert';
import 'package:flutter/material.dart';

/// Do not create FleetActivity unless the current status explicitly allows it.
Future<void> enterFleet(
  BuildContext context, {
  required bool hindi,
  required Future<String> Function() check,
  required Future<void> Function() open,
}) async {
  Map? status;
  try {
    final data = jsonDecode(await check());
    if (data is Map && data['enabled'] is bool) status = data;
  } catch (_) {
    /* Offer retry without launching the WebView. */
  }
  if (!context.mounted || ModalRoute.of(context)?.isCurrent == false) return;
  final sleep = status?['kind'] == 'sleep' && status?['enabled'] == true;
  if (status?['enabled'] == false &&
      status?['kind'] != 'sleep' &&
      status?['maintenance'] != true &&
      status?['update_required'] != true) {
    await open();
    return;
  }
  String t(String en, String hi) => hindi ? hi : en;
  final expiry = int.tryParse('${status?["expires_at"]}');
  final now = DateTime.now().millisecondsSinceEpoch;
  String time = '';
  if (sleep && expiry != null && expiry > now && expiry - now <= 86400000) {
    final ist = DateTime.fromMillisecondsSinceEpoch(
      expiry,
      isUtc: true,
    ).add(const Duration(hours: 5, minutes: 30));
    time =
        '${(ist.hour + 11) % 12 + 1}:${ist.minute.toString().padLeft(2, "0")} ${ist.hour < 12 ? "AM" : "PM"} IST';
  }
  final title = sleep
      ? t('Fleet Map is in Sleep Mode', 'फ़्लीट मैप स्लीप मोड में है')
      : status == null
      ? t('Couldn’t check Fleet Map', 'फ़्लीट मैप की स्थिति नहीं मिली')
      : t('Fleet Map is unavailable', 'फ़्लीट मैप अभी उपलब्ध नहीं है');
  final message = sleep
      ? t(
          'The map pauses overnight. You can still use Nearby Buses.',
          'रात में फ़्लीट मैप बंद रहता है। आप अभी भी आसपास की बसें देख सकते हैं।',
        )
      : status == null
      ? t(
          'Check your connection and tap Fleet Map again.',
          'इंटरनेट जाँचें और फ़्लीट मैप पर फिर टैप करें।',
        )
      : t('Please try again later.', 'थोड़ी देर बाद फिर कोशिश करें।');
  await showDialog<void>(
    context: context,
    builder: (c) => AlertDialog(
      scrollable: true,
      icon: Icon(sleep ? Icons.nightlight_round : Icons.info_outline, size: 44),
      title: Text(title),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(message, textAlign: TextAlign.center),
          if (time.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 16),
              child: Text(
                t('Reopens at $time', 'मैप $time पर फिर खुलेगा'),
                textAlign: TextAlign.center,
                style: const TextStyle(fontWeight: FontWeight.bold),
              ),
            ),
        ],
      ),
      actions: [
        FilledButton(
          onPressed: () => Navigator.pop(c),
          child: Text(t('Back to Nearby Buses', 'आसपास की बसें देखें')),
        ),
      ],
    ),
  );
}
