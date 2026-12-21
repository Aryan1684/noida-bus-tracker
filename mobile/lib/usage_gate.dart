import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import 'update_gate.dart' show govInDistribution;
import 'package:shared_preferences/shared_preferences.dart';

class UsageGate extends StatefulWidget {
  const UsageGate({super.key, required this.child});
  final Widget child;

  @override
  State<UsageGate> createState() => _UsageGateState();
}

class _UsageGateState extends State<UsageGate> {
  static const keyName = 'required_usage_notice_accepted_v1';
  bool? accepted;
  bool saving = false;
  bool failed = false;

  @override
  void initState() {
    super.initState();
    _read();
  }

  Future<void> _read() async {
    bool value = false;
    try {
      value = (await SharedPreferences.getInstance()).getBool(keyName) ?? false;
    } catch (_) {
      // Never assume agreement when preferences cannot be read.
    }
    if (mounted) setState(() => accepted = value);
  }

  Future<void> _agree() async {
    if (saving) return;
    setState(() => saving = true);
    bool saved = false;
    try {
      saved = await (await SharedPreferences.getInstance()).setBool(keyName, true);
    } catch (_) {
      saved = false;
    }
    if (!mounted) return;
    setState(() {
      saving = false;
      accepted = saved;
      failed = !saved;
    });
  }

  @override
  Widget build(BuildContext context) {
    if (accepted == true) return widget.child;
    if (accepted == null) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    final text = Theme.of(context).textTheme;
    return Scaffold(body: SafeArea(child: Center(child: SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 460),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Icon(Icons.directions_bus_rounded, size: 42),
          const SizedBox(height: 18),
          Text('Welcome to Noida Bus Tracker', style: text.headlineSmall),
          const SizedBox(height: 16),
          if (govInDistribution) ...[
            const Text('Independent community tracker. Noida Bus Tracker is not affiliated with the government or bus operator.'),
            const SizedBox(height: 12),
          ],
          Text('Usage analytics is required to use this app.', style: text.titleMedium),
          const SizedBox(height: 10),
          const Text('To count installations and diagnose problems, the app sends a random installation ID, session ID, app opens, feature usage, foreground activity updates, device model, Android version, app version and language to the tracker server.'),
          const SizedBox(height: 12),
          const Text('GPS area sharing stays separate and optional. If you do not agree to usage analytics, close the app.'),
          if (govInDistribution) ...[
            const SizedBox(height: 12),
            const Text('Use location to find buses near you while the app is open, or search for a place without granting location access.'),
            TextButton(
              onPressed: () async {
                final url = Uri.parse('https://noidabus.netlify.app/privacy.html');
                try {
                  if (await launchUrl(url, mode: LaunchMode.externalApplication)) return;
                } catch (_) {}
                if (context.mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(content: SelectableText('Privacy notice: $url')),
                  );
                }
              },
              child: const Text('Read privacy notice'),
            ),
          ],
          const SizedBox(height: 20),
          if (failed) const Text('Could not save your choice. Please try again.'),
          FilledButton(onPressed: saving ? null : _agree, child: const Text('Agree and continue')),
        ])),
    ))));
  }
}
