import 'transit_loader.dart';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

class UsageGate extends StatefulWidget {
  const UsageGate({super.key, this.language,required this.child});
  final VoidCallback? language;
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
      return const Scaffold(body: Center(child: TransitLoader(label:'Loading',compact:true)));
    }
    final hi=Localizations.localeOf(context).languageCode=='hi';
    final text = Theme.of(context).textTheme;
    return Scaffold(body: SafeArea(child: Center(child: SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 460),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(mainAxisAlignment:MainAxisAlignment.spaceBetween,children:[const Icon(Icons.directions_bus_rounded,size:42),
            if(widget.language!=null)TextButton(onPressed:widget.language,child:Text(hi?'English':'हिन्दी'))]),
          const SizedBox(height: 18),
          Text(hi?'नोएडा बस ट्रैकर में स्वागत है':'Welcome to Noida Bus Tracker', style: text.headlineSmall),
          const SizedBox(height: 16),
          Text(hi?'ऐप इस्तेमाल करने के लिए उपयोग की जानकारी साझा करना ज़रूरी है।':'Usage analytics is required to use this app.', style: text.titleMedium),
          const SizedBox(height: 10),
          Text(hi?'इंस्टॉलेशन गिनने और तकनीकी समस्याएँ समझने के लिए एक रैंडम इंस्टॉलेशन आईडी, सेशन आईडी, ऐप खुलने और इस्तेमाल होने की जानकारी, सक्रियता के अपडेट, फ़ोन मॉडल, Android संस्करण, ऐप संस्करण और भाषा सर्वर को भेजे जाते हैं।':'To count installations and diagnose problems, the app sends a random installation ID, session ID, app opens, feature usage, foreground activity updates, device model, Android version, app version and language to the tracker server.'),
          const SizedBox(height: 12),
          Text(hi?'रूट नंबर, खोज का नतीजा, लोड होने का समय और आगमन के अनुमान की त्रुटि भी भेजी जाती है। इनमें आपका लिखा पता या सटीक लोकेशन नहीं है।':'Reports include matching route IDs, search outcomes, loading times and arrival estimate errors. These reports exclude typed addresses and exact locations.'),
          Text(hi?'GPS क्षेत्र की जानकारी अलग और वैकल्पिक है। उपयोग की जानकारी देने के लिए सहमत नहीं हैं तो ऐप बंद कर दें।':'GPS area sharing stays separate and optional. If you do not agree to usage analytics, close the app.'),
          const SizedBox(height: 20),
          if (failed) Text(hi?'आपका चयन सेव नहीं हुआ। फिर कोशिश करें।':'Could not save your choice. Please try again.'),
          FilledButton(onPressed: saving ? null : _agree, child: saving?const TransitLoader(label:'Saving',compact:true):Text(hi?'सहमत हूँ, आगे बढ़ें':'Agree and continue')),
        ])),
    ))));
  }
}
