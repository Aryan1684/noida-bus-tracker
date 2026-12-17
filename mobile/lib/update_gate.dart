import 'dart:async';
import 'transit_loader.dart';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:package_info_plus/package_info_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';

const distributionChannel = String.fromEnvironment('APP_DISTRIBUTION',defaultValue:'website');
const storeDistribution = distributionChannel=='phonepe'||distributionChannel=='play';
class UpdateChannels {
  final Uri? phonepe,play;
  const UpdateChannels({this.phonepe,this.play});
  static Uri? _link(Object? value,Set<String> hosts){
    final url=value is String?Uri.tryParse(value):null;
    return url!=null&&url.scheme=='https'&&hosts.contains(url.host)&&url.userInfo.isEmpty&&!url.hasFragment?url:null;
  }
  static Future<UpdateChannels> fetch() async {
    try{
      final r=await http.get(Uri.parse('https://noidabus.netlify.app/app-update-channels.json'),headers:{'Cache-Control':'no-cache'}).timeout(const Duration(seconds:3));
      if(r.statusCode!=200||r.bodyBytes.length>4096)return const UpdateChannels();
      final data=jsonDecode(r.body);
      if(data is! Map||data['schema']!=1)return const UpdateChannels();
      return UpdateChannels(phonepe:_link(data['phonepe_url'],{'phonepeappstore.com','www.phonepeappstore.com','indusappstore.com','www.indusappstore.com','app.indusappstore.com'}),play:_link(data['play_url'],{'play.google.com'}));
    }catch(_){return const UpdateChannels();}
  }
}
class UpdateStoreButtons extends StatelessWidget{
  final UpdateChannels channels;
  const UpdateStoreButtons({super.key,this.channels=const UpdateChannels()});
  Future<void> _open(BuildContext context,Uri url) async{
    try{if(await launchUrl(url,mode:LaunchMode.externalApplication))return;}catch(_){}
    if(context.mounted)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Could not open the store. Please try again.')));
  }
  @override Widget build(BuildContext context) {
    final colors=Theme.of(context).colorScheme;
    Widget store(String key,String name,IconData icon,Uri? url) => Opacity(
      opacity:url==null?0.60:1.0,
      child:OutlinedButton.icon(
        key:Key(key),
        onPressed:url==null?null:()=>_open(context,url),
        style:OutlinedButton.styleFrom(
          minimumSize:const Size(0,48),
          disabledForegroundColor:colors.onSurface,
          side:BorderSide(color:colors.outlineVariant),
          shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(14)),
        ),
        icon:Icon(icon),
        label:Text(name,textAlign:TextAlign.center),
      ),
    );
    final available=<Widget>[
      if(channels.play!=null)store('play-update','Google Play Store',Icons.shop_outlined,channels.play),
      if(channels.phonepe!=null)store('phonepe-update','PhonePe Appstore',Icons.storefront_outlined,channels.phonepe),
    ];
    final pending=<Widget>[
      if(channels.play==null)store('play-update','Google Play Store',Icons.shop_outlined,null),
      if(channels.phonepe==null)store('phonepe-update','PhonePe Appstore',Icons.storefront_outlined,null),
    ];
    return Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      for(final button in available)...[button,const SizedBox(height:6)],
      if(pending.isNotEmpty)...[
        const SizedBox(height:6),
        Text('Coming Soon',textAlign:TextAlign.center,style:TextStyle(color:colors.onSurfaceVariant,fontWeight:FontWeight.w700,fontSize:12,letterSpacing:.4)),
        const SizedBox(height:7),
        for(final button in pending)...[button,const SizedBox(height:6)],
      ],
    ]);
  }
}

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
  UpdateChannels channels=const UpdateChannels();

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
        final links=await UpdateChannels.fetch();if(mounted)setState(()=>channels=links);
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
    return RequiredUpdateNotice(minimum: requiredVersion!, channels:channels,onClose: SystemNavigator.pop,
      onUpdate: () async {
        if(storeDistribution){if(context.mounted)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Open your app store to check for the required update.')));return;}
        try {
          if (await launchUrl(Uri.parse('https://noidabus.netlify.app/${needsAndroidUpdate(installed ?? '0.0.0','2.1.16')?'android-update.html':'downloads/noida-bus-tracker-install.apk'}'),
              mode:LaunchMode.externalApplication)) {
            if(context.mounted)ScaffoldMessenger.of(context).showSnackBar(SnackBar(content:Text(needsAndroidUpdate(installed ?? '0.0.0','2.1.16')?'Update guide opened. Follow the instructions for your installed version.':'Download requested. Open the APK from your browser downloads.')));
            return;
          }
        } catch (_) {}
        if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content:Text('Could not open the download. Check your connection and try again.')));
      });
  }
}

class RequiredUpdateNotice extends StatelessWidget {
  final String minimum;
  final VoidCallback onUpdate, onClose;
  final UpdateChannels channels;
  const RequiredUpdateNotice({super.key, required this.minimum, required this.onUpdate, required this.onClose,this.channels=const UpdateChannels()});
  @override
  Widget build(BuildContext context) => PopScope(canPop:false, child:Scaffold(
    body:SafeArea(child:Center(child:SingleChildScrollView(padding:const EdgeInsets.all(28),
      child:Column(mainAxisSize:MainAxisSize.min, children:[
        Image.asset('assets/brand.png',width:72,height:72),
        const SizedBox(height:18),Text('Update required',style:Theme.of(context).textTheme.headlineMedium),
        const SizedBox(height:10),Text('Install Noida Bus Tracker $minimum or later to continue.',textAlign:TextAlign.center),
        const SizedBox(height:22),SizedBox(width:double.infinity,child:FilledButton.icon(key:const Key('direct-update'),onPressed:storeDistribution?null:onUpdate,icon:const Icon(Icons.download),label:const Text('Direct Download'))),
        const SizedBox(height:8),UpdateStoreButtons(channels:channels),
        TextButton(onPressed:onClose,child:const Text('Close app')),
      ]))))));
}
