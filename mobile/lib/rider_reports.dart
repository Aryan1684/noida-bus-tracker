import 'transit_loader.dart';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'mobile_config.dart';

class RiderReports extends StatefulWidget {
  final String bus;
  final bool hindi;
  const RiderReports(this.bus, this.hindi, {super.key});
  @override
  State<RiderReports> createState() => _RiderReportsState();
}

class _RiderReportsState extends State<RiderReports> {
  bool busy = true;
  String report = '';
  String t(String a, String b) => widget.hindi ? b : a;
  Map<String, String> get labels => {
    'available': t('Seats available', 'सीटें खाली हैं'),
    'standing': t('Standing only', 'सिर्फ़ खड़े होने की जगह'),
    'full': t('Full', 'बस भरी है'),
  };
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load([String? seats]) async {
    setState(() => busy = true);
    final client = http.Client();
    try {
      final request = http.Request(
        seats == null ? 'GET' : 'POST',
        cfg.link('seats', seats == null ? {'bus': widget.bus} : null),
      )..followRedirects = false;
      if (seats != null) {
        request.headers['Content-Type'] = 'application/json';
        request.body = jsonEncode({'bus': widget.bus, 'seats': seats});
      }
      final r = await client
          .send(request)
          .then(http.Response.fromStream)
          .timeout(const Duration(seconds: 8));
      if (r.statusCode != 200) throw const FormatException();
      final data = jsonDecode(r.body);
      final age =
          DateTime.now().millisecondsSinceEpoch ~/ 1000 -
          (data['at'] as int? ?? 0);
      report = age >= 0 && age < 600 && labels.containsKey(data['seats'])
          ? '${labels[data['seats']]} · ${age ~/ 60} min'
          : t('No recent rider reports', 'कोई नई रिपोर्ट नहीं');
    } catch (_) {
      report = t(
        'Could not update. Try later.',
        'अपडेट नहीं हुआ। बाद में कोशिश करें।',
      );
    } finally {
      client.close();
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => SafeArea(
    child: SingleChildScrollView(
      padding: const EdgeInsets.all(20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(widget.bus, style: Theme.of(context).textTheme.titleLarge),
          Text(
            t(
              'Passenger reports · unverified · expire in 10 min',
              'यात्री की रिपोर्ट · अपुष्ट · 10 मिनट तक',
            ),
          ),
          if (busy) TransitLoader(label:t('Loading reports…','रिपोर्ट लोड हो रही हैं…')) else Text(report),
          for (final option in labels.entries)
            ListTile(
              title: Text(option.value),
              trailing: const Icon(Icons.send_outlined),
              onTap: busy ? null : () => load(option.key),
            ),
        ],
      ),
    ),
  );
}
