import 'dart:async';
import 'transit_loader.dart';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:package_info_plus/package_info_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';

bool needsAndroidUpdate(String installed, String minimum) {
  final have = installed.split('.'), need = minimum.split('.');
  for (var i = 0; i < 3; i++) {
    final a = i < have.length ? int.tryParse(have[i]) ?? 0 : 0;
    final b = i < need.length ? int.tryParse(need[i]) ?? 0 : 0;
    if (a != b) return a < b;
  }
  return false;
}

class AndroidUpdateGate extends StatefulWidget {
  final String api;
  final Widget child;
  const AndroidUpdateGate({super.key, required this.api, required this.child});
  @override
  State<AndroidUpdateGate> createState() => _AndroidUpdateGateState();
}

class _AndroidUpdateGateState extends State<AndroidUpdateGate> with WidgetsBindingObserver {
  Timer? timer;
  bool checking = false, ready = false;
  String? requiredVersion;
  String? installed;
  bool openingUpdate=false;
  String? updateMessage;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    unawaited(_check());
    timer = Timer.periodic(const Duration(minutes: 1), (_) => _check());
  }
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) unawaited(_check());
  }
  @override
  void dispose() {
    timer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  void _apply(String minimum) {
    if (!mounted || installed == null) return;
    final next = needsAndroidUpdate(installed!, minimum) ? minimum : null;
    if (ready && next == requiredVersion) return;
    if (next != null && requiredVersion == null) {
      Navigator.of(context).popUntil((route) => route.isFirst);
      unawaited(const MethodChannel('noidabus/fleet').invokeMethod<void>('closeFleet'));
    }
    setState(() { requiredVersion = next; ready = true; });
  }

  Future<void> _check() async {
    if (checking) return;
    checking = true;
    try {
      installed ??= (await PackageInfo.fromPlatform()).version;
      final prefs = await SharedPreferences.getInstance();
      final cacheKey = 'android_required_minimum_$installed';
      final saved = prefs.getString(cacheKey);
      if (!ready && saved != null && needsAndroidUpdate(installed!, saved)) _apply(saved);
      final response = await http.get(Uri.parse('${widget.api}/api/android-version'),
        headers: {'Cache-Control':'no-cache','X-App-Version':installed!}).timeout(const Duration(seconds:5));
      if (response.statusCode == 200) {
        final minimum = jsonDecode(response.body)['minimum_version'];
        if (minimum is String && RegExp(r'^\d+\.\d+\.\d+$').hasMatch(minimum)) {
          _apply(minimum);
          await prefs.setString(cacheKey, minimum);
        }
      }
    } catch (_) {
      // Keep the last verified requirement during a network outage.
    } finally {
      checking = false;
      if (mounted && !ready) setState(() => ready = true);
    }
  }
  @override
  Widget build(BuildContext context) {
    if (!ready) return const Scaffold(body:Center(child:TransitLoader(label: 'Checking app version…')));
    if (requiredVersion == null) return widget.child;
    return RequiredUpdateNotice(minimum: requiredVersion!, onClose: SystemNavigator.pop,
      pending:openingUpdate,message:updateMessage,onUpdate: () async {
        if(openingUpdate)return;
        setState((){openingUpdate=true;updateMessage='Opening download…';});
        bool opened=false;
        try {
          opened=await launchUrl(Uri.parse('https://noidabus.netlify.app/downloads/noida-bus-tracker.apk'),
              mode:LaunchMode.externalApplication);
        } catch (_) {}
        if(mounted)setState((){openingUpdate=false;updateMessage=opened?'Download opened in browser. Check downloads, then open the APK and follow Android installation prompts.':'Could not open the download. Check your connection and try again.';});
      });
  }
}

class RequiredUpdateNotice extends StatelessWidget {
  final String minimum;
  final VoidCallback onUpdate, onClose;
  final bool pending;
  final String? message;
  const RequiredUpdateNotice({super.key, required this.minimum, required this.onUpdate, required this.onClose,this.pending=false,this.message});
  @override
  Widget build(BuildContext context) => PopScope(canPop:false, child:Scaffold(
    body:SafeArea(child:Center(child:SingleChildScrollView(padding:const EdgeInsets.all(28),
      child:Column(mainAxisSize:MainAxisSize.min, children:[
        Image.asset('assets/brand.png',width:72,height:72),
        const SizedBox(height:18),Text('Update required',style:Theme.of(context).textTheme.headlineMedium),
        const SizedBox(height:10),Text('Install Noida Bus Tracker $minimum or later to continue.',textAlign:TextAlign.center),
        const SizedBox(height:22),FilledButton.icon(onPressed:pending?null:onUpdate,icon:pending?const SizedBox(width:18,height:18,child:CircularProgressIndicator(strokeWidth:2)):const Icon(Icons.download),label:Text(pending?'Opening…':'Update now')),
        if(message!=null) Padding(padding:const EdgeInsets.all(8),child:Semantics(liveRegion:true,child:Text(message!,textAlign:TextAlign.center))),
        TextButton(onPressed:onClose,child:const Text('Close app')),
      ]))))));
}
