import 'route_catalogue.dart';
import 'nearby_visuals.dart';
import 'transit_loader.dart';
import 'speed_history_chart.dart';
import 'update_gate.dart';
import 'coach_view.dart';
import 'dart:async';
import 'transit_ui.dart';
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'departure_intro.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:device_info_plus/device_info_plus.dart';
import 'package:url_launcher/url_launcher.dart';

class _TrackingFailure implements Exception {
  final String message;
  const _TrackingFailure(this.message);
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const App());
}

class App extends StatefulWidget { const App({super.key}); @override State<App> createState()=>_AppState(); }
class _AppState extends State<App> {
  String palette='Mint Transit';
  bool dark=false;
  @override
  void initState(){super.initState();_restore();}
  Future<void> _restore() async {
    final prefs=await SharedPreferences.getInstance();
    final saved=prefs.getString('app_palette');
    if(mounted)setState((){
      if(appPalettes.containsKey(saved))palette=saved!;
      dark=prefs.getBool('theme_dark')??false;
    });
  }
  Future<void> _choose(String value) async {
    setState(()=>palette=value);
    await (await SharedPreferences.getInstance()).setString('app_palette',value);
  }
  Future<void> _toggle() async {
    setState(()=>dark=!dark);
    final value=dark;
    await (await SharedPreferences.getInstance()).setBool('theme_dark',value);
  }
  @override
  Widget build(BuildContext context)=>MaterialApp(debugShowCheckedModeBanner:false,title:'Noida Bus Tracker',
    themeMode:dark?ThemeMode.dark:ThemeMode.light,theme:transitTheme(Brightness.light,palette),
    darkTheme:transitTheme(Brightness.dark,palette),home:DepartureIntro(child:AndroidUpdateGate(api:_HomeState.api,child:Home(
      dark:dark,toggle:_toggle,palette:palette,choose:_choose))));
}

class Home extends StatefulWidget {
  final bool dark;
  final VoidCallback toggle;
  final String palette;
  final ValueChanged<String> choose;
  const Home({super.key,required this.dark,required this.toggle,required this.palette,required this.choose});
  @override State<Home> createState()=>_HomeState();
}

class _HomeState extends State<Home> with WidgetsBindingObserver {
 static const api='https://noida-bus-tracker.onrender.com';
 String? analyticsVisitorId;
 bool shareGpsArea = false;
 static const _gpsAreaPreference = 'consented_broad_gps_area_v2';
 Future<void> _setGpsAreaSharing(bool enabled) async {
   if (!mounted) return;
   setState(() => shareGpsArea = enabled);
   await (await SharedPreferences.getInstance()).setBool(_gpsAreaPreference, enabled);
 }
 late String analyticsSessionId;
 String analyticsAppVersion='1.1.0';
 Map<String,Object> analyticsDeviceMetadata={};
 DateTime? analyticsLastActivity;
 bool _wasBackgrounded=false;
 Timer? enrichmentTimer, _visibilityTimer;
 int enrichmentAttempts=0;
 int _pollSeconds=10, _pollFailures=0;
 DateTime? _retryAt;
 bool _autoEnabled=false;
 final _pollRandom=math.Random();
 late final int _pollPhaseMs=_pollRandom.nextInt(10000);
 final map=MapController(); final search=TextEditingController(); Timer? refreshTimer,searchTimer,maintenanceTimer; bool maintenanceMode=false,maintenanceCheckRunning=false; String maintenanceMessage='We are making a few improvements. Please check back shortly.'; int? maintenanceExpiresAt;
 LatLng location=const LatLng(28.4598,77.5184); List<dynamic> buses=[]; List<dynamic> suggestions=[]; List<Map<String, dynamic>> routeData = [];
 Map<String, LatLng> mappedStops = {};
 Future<void>? _routesRequest;
 String? selectedRouteId; Set<String> favs={}; Map<String,List<LatLng>> history={}; Map<String,List<DateTime>> historyTimes={}; List<LatLng> trail=[]; Map<String,DateTime> alertHistory={};
 double lastSearchRadius=5;
 LatLng? _lastSuccessfulLocation;
 Map<String,LatLng> previousFixes={};
 double? gpsAccuracyMetres;
 double radius=5; bool loading=false,locating=false,movePin=false,stops=false,showRoutes=false,following=false,permissionBlocked=false,dontShowNotice=false,nearbyAlerts=false; String? error,selected,followed; String locationLabel='Use your current location'; DateTime? refreshed;
 final searchPlaces=const [['Botanical Garden',28.5641,77.3358],['Sector 37',28.5626,77.3402],['Noida City Center',28.5745,77.3560],['Sector 52',28.5850,77.3640],['Sector 62',28.6280,77.3770],['Pari Chowk',28.4652,77.5080],['Chaar Murti',28.603653,77.425343],['Ek Murti',28.6000,77.4475],['Gaur Chowk',28.6150,77.4350],['Gaur City',28.6155,77.4240],['Surajpur',28.5185,77.4990],['Kasna Village',28.4300,77.5150],['Sector 90',28.5350,77.3890],['Noida International Airport',28.17556,77.60500]];

 @override void initState(){super.initState();WidgetsBinding.instance.addObserver(this);analyticsSessionId=DateTime.now().microsecondsSinceEpoch.toString()+'-'+hashCode.toString();_initAnalytics();_initApp();_loadRoutes();_checkForUpdate();_pollMaintenanceStatus();maintenanceTimer=Timer.periodic(const Duration(seconds:60),(_)=>_pollMaintenanceStatus());_visibilityTimer=Timer.periodic(const Duration(seconds:1),(_)=>_pruneExpiredBuses());}
 @override void dispose(){WidgetsBinding.instance.removeObserver(this);refreshTimer?.cancel();enrichmentTimer?.cancel();_visibilityTimer?.cancel();searchTimer?.cancel();maintenanceTimer?.cancel();_playbackTimer?.cancel();search.dispose();super.dispose();}

 @override
 void didChangeAppLifecycleState(AppLifecycleState state) {
  if (state == AppLifecycleState.paused || state == AppLifecycleState.inactive || state == AppLifecycleState.hidden) {
    _wasBackgrounded = true;
    _playbackTimer?.cancel();_playbackTimer=null;
    refreshTimer?.cancel();
    enrichmentTimer?.cancel();
    return;
  }
  if (state == AppLifecycleState.resumed && _wasBackgrounded) {
    _wasBackgrounded = false;
    _pruneExpiredBuses();
    unawaited(_loadRoutes());
    if (analyticsVisitorId != null) unawaited(_recordAppOpen());
    if (maintenanceMode) unawaited(_pollMaintenanceStatus());
    else if (_autoEnabled) _auto();
  }
}
 Future<void> _initApp() async {
  final prefs = await SharedPreferences.getInstance();
  if (!mounted) return;

  setState(() {
    favs = (prefs.getStringList('favs') ?? []).toSet();
    dontShowNotice = prefs.getBool('dont_show_notice') ?? false;
    nearbyAlerts = prefs.getBool('nearby_alerts') ?? false;
    interactionHaptics = prefs.getBool('interaction_haptics') ?? false;
    shareGpsArea = prefs.getBool(_gpsAreaPreference) ?? false;
  });

  if (!dontShowNotice) {
    await Future.delayed(const Duration(milliseconds: 700));
    if (mounted && !dontShowNotice) {
      await _notice();
    }
  }

}

 Future<void> _notice() async {
  if (!mounted) return;

  var dontAgain = dontShowNotice;

  await showDialog<void>(
    context: context,
    barrierDismissible: false,
    builder: (dialogContext) {
      return StatefulBuilder(
        builder: (context, setDialogState) {
          return AlertDialog(
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(24),
            ),
            title: const Text('One important note'),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Text(
                  'Bus locations come from live GPS data. The “moving towards” information is an estimate from recent movement and can be wrong near junctions, turns or route changes.',
                  style: TextStyle(height: 1.45),
                ),
                const SizedBox(height: 14),
                const Align(
                  alignment: Alignment.centerLeft,
                  child: Text(
                    'Not a government website.\n'
                    'This is an independent project made by a curious BTech student.\n\n'
                    'Data source: MARGDARSHI · UPSRTC',
                    style: TextStyle(
                      height: 1.45,
                      fontSize: 12,
                      color: Color(0xFF6B7280),
                    ),
                  ),
                ),
                const SizedBox(height: 8),
                CheckboxListTile(
                  value: dontAgain,
                  contentPadding: EdgeInsets.zero,
                  controlAffinity: ListTileControlAffinity.leading,
                  title: const Text(
                    'Don’t show this again',
                    style: TextStyle(fontWeight: FontWeight.w600),
                  ),
                  onChanged: (value) {
                    setDialogState(() {
                      dontAgain = value ?? false;
                    });
                  },
                ),
              ],
            ),
            actions: [
              FilledButton(
                onPressed: () => Navigator.pop(dialogContext),
                child: const Text('Got it'),
              ),
            ],
          );
        },
      );
    },
  );

  final prefs = await SharedPreferences.getInstance();
  await prefs.setBool('dont_show_notice', dontAgain);

  if (mounted) {
    setState(() {
      dontShowNotice = dontAgain;
    });
  }
}

 Future<void> _initAnalytics() async {
  try {
   final prefs=await SharedPreferences.getInstance();
   analyticsVisitorId=prefs.getString('analytics_visitor_id');
   if(analyticsVisitorId==null||analyticsVisitorId!.isEmpty){
    analyticsVisitorId=DateTime.now().microsecondsSinceEpoch.toString()+'-'+hashCode.toString();
    await prefs.setString('analytics_visitor_id',analyticsVisitorId!);
   }
   final info=await PackageInfo.fromPlatform();
   analyticsAppVersion=info.version;
   if(Platform.isAndroid){
    try{
     final android=await DeviceInfoPlugin().androidInfo;
     analyticsDeviceMetadata={
      'device_brand':android.brand,
      'device_manufacturer':android.manufacturer,
      'device_model':android.model,
      'android_version':android.version.release,
      'android_sdk_int':android.version.sdkInt,
     };
    }catch(_){}
   }
   await _recordAppOpen();
  } catch (_) {}
 }

 Future<void> _recordAppOpen() async {
  await _sendAnalytics('app_open');
  final prefs=await SharedPreferences.getInstance();
  final firstOpenTracked=prefs.getBool('analytics_first_open_tracked')??false;
  if(!firstOpenTracked){
   final recorded=await _sendAnalytics('first_open');
   if(recorded)await prefs.setBool('analytics_first_open_tracked',true);
  }
 }

 Future<Map<String,String>> _appHeaders([Map<String,String> base = const {}]) async {
  final headers = <String,String>{...base};
  try {
    analyticsAppVersion = (await PackageInfo.fromPlatform()).version;
  } catch (_) {}
  headers['X-App-Version'] = analyticsAppVersion;
  headers['X-App-Platform'] = 'android';
  return headers;
 }

 Future<bool> _sendAnalytics(String name,[Map<String,Object>? parameters]) async {
  final visitor=analyticsVisitorId;
  if(visitor==null||visitor.isEmpty)return false;
  final now=DateTime.now();
  if(analyticsLastActivity==null||now.difference(analyticsLastActivity!)>const Duration(minutes:30)){
   analyticsSessionId=now.microsecondsSinceEpoch.toString()+'-'+hashCode.toString();
  }
  analyticsLastActivity=now;
  try {
   final response=await http.post(
    Uri.parse(api+'/api/analytics/event'),
    headers: await _appHeaders({'Content-Type':'application/json','Accept':'application/json'}),
    body:jsonEncode({
     'event_name':name,
     'path':name=='fleet_map_opened'?'/mobile/fleet':'/mobile',
     'session_id':analyticsSessionId,
     'visitor_id':visitor,
     'source':'android',
     'device_type':'mobile',
     'os':Platform.operatingSystem,
     'language':Platform.localeName,
     'app_version':analyticsAppVersion,
     'metadata':{
      ...analyticsDeviceMetadata,
      'install_id':visitor,
      if(parameters!=null)...parameters,
     },
    }),
   ).timeout(const Duration(seconds:5));
   if(response.statusCode<200||response.statusCode>=300)return false;
   final body=jsonDecode(response.body);
   return body is Map<String,dynamic>&&body['success']==true;
  } catch (_) {
   return false;
  }
 }

 Future<void> _analytics(String name, [Map<String,Object>? parameters]) async {
  final normalizedEvent = switch(name){
   'current_location_used' => 'location_used',
   'location_searched' => 'place_search',
   _ => name,
  };
  await _sendAnalytics(normalizedEvent,parameters);
 }
 Future<void> _checkForUpdate() async {
  try {
    final info = await PackageInfo.fromPlatform();
    final manifestUri = Uri.parse('$api/api/android-version?ts=${DateTime.now().millisecondsSinceEpoch}');
    final response = await http.get(manifestUri, headers: {'Cache-Control': 'no-cache','X-App-Version':info.version}).timeout(const Duration(seconds: 8));
    if (response.statusCode != 200) return;
    final decoded = jsonDecode(response.body);
    if (decoded is! Map<String, dynamic>) return;

    final data = decoded;
    final latest = data['notice_version']?.toString();
    if (latest == null || !RegExp(r'^\d+\.\d+\.\d+$').hasMatch(latest) || !_isVersionNewer(latest, info.version)) return;
    final prefs = await SharedPreferences.getInstance();
    final noticeKey = 'android_optional_notice_seen_$latest';
    if (prefs.getBool(noticeKey) == true || !mounted) return;
    await prefs.setBool(noticeKey, true);
    if (!mounted) return;

    final message = data['notice_message']?.toString() ?? 'A newer version of Noida Bus Tracker is available.';
    final rawUrl = data['download_url']?.toString() ?? '';
    final updateUri = Uri.tryParse(rawUrl);
    final validUpdateUri = updateUri != null &&
        updateUri.scheme == 'https' &&
        updateUri.host.isNotEmpty;

    await showDialog<void>(
      context: context,
      barrierDismissible: true,
      builder: (dialogContext) => PopScope(
        canPop: true,
        child: Dialog(
          backgroundColor: const Color(0xFF19192F),
          insetPadding: const EdgeInsets.symmetric(horizontal: 20, vertical: 24),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(28)),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(22, 26, 22, 20),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Center(
                    child: Container(
                      width: 82,
                      height: 82,
                      decoration: BoxDecoration(
                        color: const Color(0xFFAFA8FF),
                        borderRadius: BorderRadius.circular(26),
                      ),
                      child: const Icon(
                        Icons.system_update_alt_rounded,
                        size: 43,
                        color: Color(0xFF262544),
                      ),
                    ),
                  ),
                  const SizedBox(height: 22),
                  Text(
                    'A better ride starts here',
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 24,
                      height: 1.15,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                  const SizedBox(height: 10),
                  Text(
                    'Noida Bus Tracker version $latest is ready to install.',
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      color: Color(0xFFD3D9D0),
                      fontSize: 14,
                      height: 1.45,
                    ),
                  ),
                  const SizedBox(height: 18),
                  Container(
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: const Color(0xFF292747),
                      borderRadius: BorderRadius.circular(18),
                      border: Border.all(color: const Color(0xFF3D3955)),
                    ),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Icon(Icons.verified_rounded, color: Color(0xFFAFA8FF), size: 21),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            message,
                            style: const TextStyle(
                              color: Color(0xFFE5E4F5),
                              fontSize: 12,
                              height: 1.45,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 15),
                  Wrap(
                    alignment: WrapAlignment.center,
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 7),
                        decoration: BoxDecoration(
                          color: const Color(0xFF302C50),
                          borderRadius: BorderRadius.circular(30),
                        ),
                        child: Text(
                          'Installed: ${info.version}',
                          style: const TextStyle(color: Color(0xFFE5E4F5), fontSize: 11, fontWeight: FontWeight.w700),
                        ),
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 7),
                        decoration: BoxDecoration(
                          color: const Color(0xFFAFA8FF),
                          borderRadius: BorderRadius.circular(30),
                        ),
                        child: Text(
                          'Latest: $latest',
                          style: const TextStyle(color: Color(0xFF262544), fontSize: 11, fontWeight: FontWeight.w800),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 20),
                  SizedBox(
                    height: 54,
                    child: FilledButton(
                      style: FilledButton.styleFrom(
                        backgroundColor: const Color(0xFFAFA8FF),
                        foregroundColor: const Color(0xFF262544),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                        textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w900),
                      ),
                      onPressed: () async {
                        if (!validUpdateUri) {
                          await Clipboard.setData(ClipboardData(text: rawUrl));
                          if (dialogContext.mounted) {
                            _info('The update link is not configured correctly. The available link has been copied.');
                          }
                          return;
                        }
                        try {
                          final opened = await launchUrl(
                            updateUri,
                            mode: LaunchMode.externalApplication,
                          );
                          if (!opened && dialogContext.mounted) {
                            await Clipboard.setData(ClipboardData(text: rawUrl));
                            _info('Could not open the APK link. It has been copied so you can open it in your browser.');
                          } else if (opened) {
                            unawaited(_analytics('apk_download_clicked', {'app_version':latest, 'placement':'android_update'}));
                            if(dialogContext.mounted) Navigator.pop(dialogContext);
                            _actionFeedback('Download opened in browser. Open the APK after it downloads and follow Android installation prompts.');
                          }
                        } catch (_) {
                          if (dialogContext.mounted) {
                            await Clipboard.setData(ClipboardData(text: rawUrl));
                            _info('Could not open the APK link. It has been copied so you can open it in your browser.');
                          }
                        }
                      },
                      child: const Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Icon(Icons.download_rounded, size: 21),
                          SizedBox(width: 9),
                          Text('Update Now'),
                          SizedBox(width: 8),
                          Icon(Icons.north_east_rounded, size: 17),
                        ],
                      ),
                    ),
                  ),
                  ...[
                    const SizedBox(height: 7),
                    TextButton(
                      onPressed: () => Navigator.pop(dialogContext),
                      child: const Text('Maybe later', style: TextStyle(color: Color(0xFFD3D9D0))),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  } catch (_) {}
 }

 bool _isVersionNewer(String a, String b) {
  List<int> parts(String v) => v.split('.').map((x) => int.tryParse(x.replaceAll(RegExp(r'[^0-9]'), '')) ?? 0).toList();
  final x = parts(a), y = parts(b);
  for (var i = 0; i < 3; i++) {
    final xv = i < x.length ? x[i] : 0;
    final yv = i < y.length ? y[i] : 0;
    if (xv != yv) return xv > yv;
  }
  return false;
 }

 Future<bool> _checkMaintenanceStatus() async {
  if (maintenanceCheckRunning) return maintenanceMode;
  maintenanceCheckRunning = true;

  try {
    final response = await http.get(
      Uri.parse('$api/api/maintenance?_=${DateTime.now().millisecondsSinceEpoch}'),
      headers: await _appHeaders({'Cache-Control': 'no-cache'}),
    ).timeout(const Duration(seconds: 5));

    if (response.statusCode != 200) return maintenanceMode;

    final decoded = jsonDecode(response.body);
    if (decoded is! Map<String, dynamic>) return maintenanceMode;

    if (decoded['enabled'] == true) {
      _enableMaintenance(decoded);
      return true;
    }

    _disableMaintenance();
    return false;
  } catch (_) {
    return maintenanceMode;
  } finally {
    maintenanceCheckRunning = false;
  }
}

 Future<void> _pollMaintenanceStatus() async {
  final wasEnabled = maintenanceMode;
  final enabled = await _checkMaintenanceStatus();

  if (wasEnabled && !enabled && mounted) {
    await _load(auto: true);
  }
}

 void _enableMaintenance(Map<String, dynamic> data) {
  final message = (data['message'] ?? 'We are making a few improvements. Please check back shortly.').toString();
  final rawExpiry = data['expires_at'];
  final expiry = rawExpiry is num ? rawExpiry.toInt() : int.tryParse(rawExpiry?.toString() ?? '');

  refreshTimer?.cancel();
  enrichmentTimer?.cancel();
  maintenanceTimer?.cancel();
  maintenanceTimer = Timer.periodic(const Duration(seconds: 10), (_) => _pollMaintenanceStatus());

  if (!mounted) return;
  if (maintenanceMode && maintenanceMessage == message && maintenanceExpiresAt == expiry) return;

  setState(() {
    maintenanceMode = true;
    maintenanceMessage = message;
    maintenanceExpiresAt = expiry;
    buses = [];
    selected = null;
    followed = null;
    following = false;
    loading = false;
    error = null;
  });
}

 void _disableMaintenance() {
  if (!mounted || !maintenanceMode) return;
  maintenanceTimer?.cancel();
  maintenanceTimer = Timer.periodic(const Duration(seconds: 60), (_) => _pollMaintenanceStatus());
  setState(() {
    maintenanceMode = false;
    maintenanceMessage = 'We are making a few improvements. Please check back shortly.';
    maintenanceExpiresAt = null;
  });
}

 Widget _maintenancePage() {
  final expiry = maintenanceExpiresAt == null
      ? null
      : DateTime.fromMillisecondsSinceEpoch(maintenanceExpiresAt!);
  final scheduledTime = expiry == null
      ? null
      : '${expiry.hour.toString().padLeft(2, '0')}:${expiry.minute.toString().padLeft(2, '0')} on ${expiry.day.toString().padLeft(2, '0')}/${expiry.month.toString().padLeft(2, '0')}/${expiry.year}';

  return Scaffold(
    body: SafeArea(
      child: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 480),
            child: Card(
              elevation: 0,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(28),
                side: BorderSide(color: Theme.of(context).dividerColor),
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 36),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      width: 88,
                      height: 88,
                      decoration: BoxDecoration(
                        color: const Color(0xFFAFA8FF).withOpacity(.2),
                        borderRadius: BorderRadius.circular(26),
                      ),
                      child: const Icon(
                        Icons.construction_rounded,
                        size: 44,
                        color: Color(0xFF6256AD),
                      ),
                    ),
                    const SizedBox(height: 24),
                    const Text(
                      'We’ll be back soon.',
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 28, fontWeight: FontWeight.w900),
                    ),
                    const SizedBox(height: 12),
                    Text(
                      maintenanceMessage,
                      textAlign: TextAlign.center,
                      style: const TextStyle(fontSize: 15, height: 1.55),
                    ),
                    const SizedBox(height: 18),
                    if (scheduledTime != null)
                      Text(
                        'Scheduled return: $scheduledTime',
                        textAlign: TextAlign.center,
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      ),
                    const SizedBox(height: 12),
                    const Text(
                      'Live bus tracking is paused during maintenance. The app will check service status automatically.',
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 13, height: 1.5, color: Color(0xFF6B7280)),
                    ),
                    const SizedBox(height: 24),
                    SizedBox(
                      width: double.infinity,
                      child: FilledButton.icon(
                        onPressed: () => _pollMaintenanceStatus(),
                        icon: const Icon(Icons.refresh_rounded),
                        label: const Text('Check status'),
                      ),
                    ),
                    const SizedBox(height: 10),
                    SizedBox(
                      width: double.infinity,
                      child: OutlinedButton.icon(
                        onPressed: _feedback,
                        icon: const Icon(Icons.feedback_outlined),
                        label: const Text('Feedback & suggestions'),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

 void _useCatalogue(String source) {
  final catalogue=RouteCatalogue.parse(source);
  if(mounted) setState(() {
    routeData=catalogue.routes;
    mappedStops=catalogue.stops;
    if(selectedRouteId!=null && !routeData.any((r)=>r['id']==selectedRouteId)) selectedRouteId=null;
  });
 }

 Future<void> _loadRoutes() {
  return _routesRequest ??= _refreshRouteCatalogue().whenComplete(() {_routesRequest=null;});
 }

 String routeCatalogueStatus='Checking route catalogue…';
 Future<void> _refreshRouteCatalogue() async {
  if(mounted)setState(()=>routeCatalogueStatus='Checking route catalogue…');
  try {
    final prefs=await SharedPreferences.getInstance();
    if(routeData.isEmpty) {
      try {
        final cached=prefs.getString('routeCatalogue');
        if(cached!=null) _useCatalogue(cached);
        else _useCatalogue(await rootBundle.loadString('assets/noida-network.json'));
      } catch (_) {try{_useCatalogue(await rootBundle.loadString('assets/noida-network.json'));}catch(_) {}}
    }
    final response=await http.get(Uri.parse('https://noidabus.netlify.app/assets/noida-network.json'),
      headers: {'Cache-Control':'no-cache'}).timeout(const Duration(seconds:10));
    if(response.statusCode!=200)throw const FormatException('Route catalogue unavailable');
    final source=utf8.decode(response.bodyBytes);
    _useCatalogue(source);
    await prefs.setString('routeCatalogue',source);
    if(mounted)setState(()=>routeCatalogueStatus='Online route catalogue checked');
  } catch (_) {if(mounted)setState(()=>routeCatalogueStatus=routeData.isEmpty?'Route catalogue unavailable':'Showing saved or bundled route catalogue');}
 }

 bool _openingFleet=false;
 Future<void> _openFleet() async {
  if(_openingFleet)return;
  _openingFleet=true;
  _actionFeedback('Opening Fleet Map…');
  unawaited(_analytics('fleet_map_opened'));
  try {
    await const MethodChannel('noidabus/fleet').invokeMethod<void>('open');
  } catch (_) {
    if (mounted) _info('The fleet map could not open. Please try again.');
  } finally { _openingFleet=false; }
 }

 bool _openingRoutes=false;
 Future<void> _openRoutes() async {
  if(_openingRoutes)return;
  _openingRoutes=true;
  _actionFeedback('Opening routes & stops…');
  if (routeData.isEmpty) await _loadRoutes();
  _openingRoutes=false;
  if (!mounted) return;
  unawaited(_analytics('routes_opened'));
  showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (sheetContext) => SafeArea(
      child: SizedBox(
        height: MediaQuery.of(sheetContext).size.height * .75,
        child: routeData.isEmpty
            ? Center(child:Column(mainAxisSize:MainAxisSize.min,children:[const Text('Route data is unavailable right now.'),TextButton(onPressed:(){Navigator.pop(sheetContext);unawaited(_openRoutes());},child:const Text('Retry'))]))
            : ListView(
                padding: const EdgeInsets.fromLTRB(12, 4, 12, 24),
                children: [
                  const Padding(
                    padding: EdgeInsets.all(12),
                    child: Text('Routes & stops', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w900)),
                  ),
                  const Padding(
                    padding: EdgeInsets.fromLTRB(12, 0, 12, 12),
                    child: Text('Choose a route or tap a stop to centre the map and find nearby buses.', style: TextStyle(fontSize: 12, color: Color(0xFF6B7280))),
                  ),
                  ListTile(leading:const Icon(Icons.info_outline),title:Text(routeCatalogueStatus)),
                  ...routeData.map((route) {
                    final locations = <String>{...List<String>.from(route['stops']), for(final d in route['directions'] as List? ?? []) ...List<String>.from(d['stops'])}.where(mappedStops.containsKey).toList();
                    final paths = (route['paths'] as List).cast<List<LatLng>>();
                    final landmarks = List<String>.from(route['landmarks'] ?? []);
                    return ExpansionTile(
                      leading: Icon(Icons.route_rounded,color:RouteCatalogue.color(route)),
                      title: Text(route['name'] as String),
                      subtitle: Text("${route['id']} · ${locations.length} listed locations"),
                      children: [
                        if (route['note'] != null) ListTile(title: Text(route['note'] as String)),
                        if (landmarks.isNotEmpty) ListTile(
                          title: const Text('Landmarks along the route'),
                          subtitle: Text(landmarks.join(' · ')),
                        ),
                        if (paths.isNotEmpty) TextButton.icon(
                          icon: const Icon(Icons.map_outlined),
                          label: const Text('View route on map'),
                          onPressed: () {
                            Navigator.pop(sheetContext);
                            setState(() { selectedRouteId = route['id']; showRoutes = true; });
                            _actionFeedback('Route highlighted: '+route['name'].toString(),success:true);
                            map.fitCamera(CameraFit.coordinates(
                              coordinates: paths.expand((path) => path).toList(),
                              padding: const EdgeInsets.all(30),
                            ));
                          },
                        ),
                        for(final direction in (route['directions'] as List? ?? [{'label':'Stops','stops':locations}])) ...[
                          ListTile(title:Text(direction['label'].toString(),style:const TextStyle(fontWeight:FontWeight.bold)),
                            subtitle:direction['status']==null?null:Text(direction['status'].toString())),
                          for(final name in List<String>.from(direction['stops']).where(mappedStops.containsKey)) ListTile(
                            dense:true,title:Text(name),trailing:const Icon(Icons.location_on_outlined),
                            onTap:() async {
                              final point=mappedStops[name];
                              if(point==null) return;
                              Navigator.pop(sheetContext);
                              setState(() {selectedRouteId=route['id'];showRoutes=true;stops=true;});
                              _actionFeedback('Stop selected: '+name,success:true);
                              await _set(point,name,true);
                            },
                          ),
                        ],
                      ],
                    );
                  }),
                ],
              ),
      ),
    ),
  );
 }

 Future<void> _location() async {
  if (locating) return;
  setState(() { locating = true; error = null; permissionBlocked = false; });
  try {
    if (!await Geolocator.isLocationServiceEnabled()) {
      if (mounted) {
        setState(() { locationLabel = 'Location services are off'; error = 'Turn on Location/GPS and tap again.'; });
        await Geolocator.openLocationSettings();
      }
      return;
    }
    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }
    if (permission == LocationPermission.denied) {
      if (mounted) {
        setState(() { locationLabel = 'Location permission denied'; error = 'Allow Location permission to find buses near you.'; });
        _info('Location permission is required for current location.');
      }
      return;
    }
    if (permission == LocationPermission.deniedForever) {
      if (mounted) {
        setState(() { permissionBlocked = true; locationLabel = 'Location permission is blocked'; error = 'Allow Location permission in app settings.'; });
        _info('Location permission is blocked. Open app settings and allow Location.');
      }
      return;
    }
    final position = await Geolocator.getCurrentPosition(
      locationSettings: const LocationSettings(
        accuracy: LocationAccuracy.high,
        timeLimit: Duration(seconds: 15),
      ),
    );
    if (!mounted) return;
    unawaited(_analytics('current_location_used'));
    unawaited(_shareDemandFromFix(position.latitude, position.longitude));
    _actionFeedback('Location found · accuracy about '+position.accuracy.round().toString()+' m',success:true);
    await _set(LatLng(position.latitude, position.longitude), 'Current location', true,accuracy:position.accuracy);
  } on TimeoutException {
    if (mounted) {
      setState(() { locationLabel = 'GPS fix timed out'; error = 'Try again outdoors or check GPS.'; });
      _info('GPS took too long to respond. Please try again.');
    }
  } catch (_) {
    if (mounted) {
      setState(() { locationLabel = 'Location unavailable'; error = 'Could not get your current location. Try again.'; });
      _info('Could not get your current location. Check GPS and Location permission.');
    }
  } finally {
    if (mounted) setState(() => locating = false);
  }
}

 Future<void> _set(LatLng p,String label,bool load,{double? accuracy}) async {setState(() { location=p; locationLabel=label; selected=null; error=null; gpsAccuracyMetres=accuracy; });map.move(p,14.5);if(load){await _load();_auto();}}
 int get _retrySeconds => math.max(0, ((_retryAt?.difference(DateTime.now()).inMilliseconds ?? 0)/1000).ceil());
 void _backoff([String? retryAfter]) {
  _pollFailures=math.min(5,_pollFailures+1);
  final hint=(int.tryParse(retryAfter ?? '') ?? 0).clamp(0,300).toInt();
  final delay=math.max(hint,math.min(120,10*(1<<_pollFailures)));
  _retryAt=DateTime.now().add(Duration(seconds:delay+_pollRandom.nextInt(6)));
 }
 void _auto(){
  _autoEnabled=true;
  refreshTimer?.cancel();
  if(!mounted || _wasBackgrounded || maintenanceMode)return;
  final now=DateTime.now().millisecondsSinceEpoch;
  final earliest=now+math.max(1,_retrySeconds*1000);
  final next=_pollSeconds>10 ? now+math.max(_pollSeconds,_retrySeconds)*1000 : ((earliest-_pollPhaseMs+9999)~/10000)*10000+_pollPhaseMs;
  refreshTimer=Timer(Duration(milliseconds:next-now),() async {
    if(!mounted || _wasBackgrounded || maintenanceMode)return;
    if(!loading && _retrySeconds==0)await _load(auto:true);
    if(mounted && !maintenanceMode)_auto();
  });
 }
 void _scheduleEnrichment(bool pending, LatLng requestedLocation, double requestedRadius) {
  // Normal 10-second refresh already picks up enrichment.
  enrichmentTimer?.cancel();
 }
 double _busVisibilityDeadline(dynamic bus) {
  final now=DateTime.now().millisecondsSinceEpoch.toDouble();
  final raw=double.tryParse(bus['gps_fix_time']?.toString()??'');
  if(raw!=null && raw.isFinite){
    final seconds=raw>=1e15?raw/1e6:raw>=1e12?raw/1000:raw;
    if(seconds>=946684800 && seconds*1000<=now+120000)return seconds*1000+3600000;
  }
  final old=bus['_visibilityDeadline'];
  if(old is num)return old.toDouble();
  final age=double.tryParse(bus['gps_age_seconds']?.toString()??'');
  final snapshot=double.tryParse(bus['snapshot_age_seconds']?.toString()??'0')??0;
  return age!=null&&age.isFinite&&age>=0&&snapshot.isFinite&&snapshot>=0?now+(3600-age-snapshot)*1000:double.infinity;
 }
 bool _busVisible(dynamic bus)=>_busVisibilityDeadline(bus)>DateTime.now().millisecondsSinceEpoch;
 void _pruneExpiredBuses(){
  if(!mounted||_wasBackgrounded)return;
  final visible=buses.where(_busVisible).toList();
  if(visible.length==buses.length)return;
  setState((){
    buses=visible;
    if(selected!=null&&_find(selected!)==null){selected=null;trail=[];}
    if(followed!=null&&_find(followed!)==null){followed=null;following=false;}
  });
 }
 Future<void> _load({bool auto=false, bool enrichmentOnly=false}) async {
  if (loading || maintenanceMode || (auto && _wasBackgrounded)) return;
  if(_retrySeconds>0){if(!auto)_actionFeedback('Waiting for the next allowed GPS check ($_retrySeconds s).');return;}
  if(!mounted)return;
  setState(() => loading = true);
  if (!auto && !enrichmentOnly && await _checkMaintenanceStatus()){if(mounted)setState(()=>loading=false);return;}
  if(!mounted || maintenanceMode){if(mounted)setState(()=>loading=false);return;}
  enrichmentTimer?.cancel();
  if (!enrichmentOnly) {
    enrichmentAttempts=0;
    // Count manual refresh actions; avoid a new analytics write every 10s.
    if (!auto) unawaited(_analytics('refresh', {'refresh_mode': 'manual'}));
  }
  final requestedLocation=location;
  final requestedRadius = radius;
  final u = Uri.parse(
    api +
        '/api/buses/nearby?lat=' +
        location.latitude.toString() +
        '&lon=' +
        location.longitude.toString() +
        '&radius=' +
        requestedRadius.toString(),
  );

  try {
    final r = await http.get(u, headers: await _appHeaders()).timeout(const Duration(seconds: 20));
    if (r.statusCode == 503) {
      try {
        final body = jsonDecode(r.body);
        if (body is Map<String, dynamic> && body['maintenance'] == true) {
          _enableMaintenance(body);
          return;
        }
      } catch (_) {}
    }
    if (r.statusCode == 429 || r.statusCode == 503) _backoff(r.headers['retry-after']);
    if (r.statusCode != 200) {
      String reason='The tracking service is temporarily unavailable. Please try again in a little while.';
      if(r.statusCode==429) {
        reason="We're experiencing high demand right now. Please try again in a little while.";
      } else if(r.statusCode==503) {
        try {
          final body=jsonDecode(r.body);
          final detail=body is Map ? body['detail'] : null;
          final code=detail is Map ? detail['code'] : null;
          if(code=='warming') reason='The tracker is starting up and waiting for GPS data.';
          if(code=='expired') reason='The upstream bus GPS feed has not refreshed in time.';
          if(code=='available'||code=='empty') reason='Live bus GPS data is temporarily unavailable.';
        } catch (_) {}
      } else if(r.statusCode>=400&&r.statusCode<500) {
        reason='This search could not be processed. Check the location and radius.';
      }
      throw _TrackingFailure(reason);
    }
    _pollSeconds=(int.tryParse(r.headers['x-tracker-poll-after'] ?? '') ?? 10).clamp(10,120).toInt();
    _pollFailures=0;
    _retryAt=null;

    final d = jsonDecode(r.body);
    final next = List<dynamic>.from(d['buses'] ?? []).where(_busVisible).map((b)=>{...(b as Map), '_visibilityDeadline':_busVisibilityDeadline(b)}).toList();
    if (!mounted || location!=requestedLocation || radius!=requestedRadius || maintenanceMode) return;

    next.sort((a, b) {
      final da = double.tryParse(a['distance_km']?.toString() ?? '');
      final db = double.tryParse(b['distance_km']?.toString() ?? '');
      return (da ?? double.infinity).compareTo(db ?? double.infinity);
    });

    for (final bus in next) {
      final id = bus['bus_id']?.toString();
      final lat = double.tryParse(bus['latitude']?.toString() ?? '');
      final lon = double.tryParse(bus['longitude']?.toString() ?? '');
      if (id == null || lat == null || lon == null) continue;

      final samples = <int,LatLng>{};
      final existingPoints=history[id]??[];
      final existingTimes=historyTimes[id]??[];
      final cutoff=DateTime.now().subtract(const Duration(minutes:45)).millisecondsSinceEpoch;
      for(var i=0;i<existingPoints.length&&i<existingTimes.length;i++){
        final ms=existingTimes[i].millisecondsSinceEpoch;
        if(ms>=cutoff)samples[ms]=existingPoints[i];
      }
      final server=bus['speed_history'];
      if(server is List){
        for(final point in server){
          if(point is! Map)continue;
          final stamp=double.tryParse(point['time']?.toString()??'');
          final plat=double.tryParse(point['latitude']?.toString()??'');
          final plon=double.tryParse(point['longitude']?.toString()??'');
          if(stamp==null||!stamp.isFinite||plat==null||plon==null||!plat.isFinite||!plon.isFinite||plat.abs()>90||plon.abs()>180)continue;
          final ms=(stamp*1000).round();
          if(ms>=cutoff&&ms<=DateTime.now().millisecondsSinceEpoch+120000)samples[ms]=LatLng(plat,plon);
        }
      }
      final times=samples.keys.toList()..sort();
      history[id]=times.map((t)=>samples[t]!).toList();
      historyTimes[id]=times.map((t)=>DateTime.fromMillisecondsSinceEpoch(t)).toList();
    }

    if (!mounted) return;

    setState(() {
      previousFixes = {
        for(final b in buses)
          if(b['latitude'] is num && b['longitude'] is num)
            b['bus_id'].toString(): LatLng((b['latitude'] as num).toDouble(),(b['longitude'] as num).toDouble()),
      };
      lastSearchRadius=requestedRadius;
      _lastSuccessfulLocation=requestedLocation;
      buses = next;
      refreshed = DateTime.now();
      error = null;
    });

    if (!auto && !enrichmentOnly) _actionFeedback('GPS check complete · ${next.length} buses found',success:true);
    _scheduleEnrichment(next.any((b)=>b['enrichment_status']=='pending'),requestedLocation,requestedRadius);
    if (!enrichmentOnly) _checkNearbyAlert(next);

    if (following && followed != null) {
      final bus = _find(followed!);
      if (bus != null) _center(bus, false);
    }
  } catch (failure) {
    if (_retrySeconds==0) _backoff();
    if (mounted && !maintenanceMode && location==requestedLocation && radius==requestedRadius) {
      final reason=failure is _TrackingFailure ? failure.message : failure is TimeoutException
          ? 'The tracking server took too long to respond.' : failure is FormatException
          ? 'The tracking server returned an unexpected response.' : 'Could not reach the tracking server. Check your internet connection.';
      setState(() {
        final sameSearch=_lastSuccessfulLocation==requestedLocation && lastSearchRadius==requestedRadius;
        buses=sameSearch ? buses.where(_busVisible).map((b)=>{...(b as Map), 'data_stale':true, 'is_stale':true, 'prediction_applied':false, 'prediction_available':false, 'forecast_3m_available':false, 'forecast_3m':null, 'movement_is_current':false}).toList() : [];
        if(!sameSearch) refreshed=null;
        error = reason + (buses.isEmpty ? ' Live bus positions are not available yet.' : ' Showing last known positions, not live GPS.') + ' Retrying automatically.';
      });
    }
  } finally {
    if (mounted) { setState(() => loading = false); if(_autoEnabled && !maintenanceMode)_auto(); }
  }
}

 void _checkNearbyAlert(List<dynamic> next) {
  if (!nearbyAlerts || next.isEmpty || !mounted) return;

  final now = DateTime.now();
  dynamic nearest;
  double? nearestDistance;

  for (final bus in next) {
    final distance = double.tryParse(bus['distance_km']?.toString() ?? '');
    if (distance == null || distance > 1) continue;

    if (nearestDistance == null || distance < nearestDistance!) {
      nearest = bus;
      nearestDistance = distance;
    }
  }

  if (nearest == null || nearestDistance == null) return;

  final id = nearest['bus_id'].toString();
  final lastAlert = alertHistory[id];

  if (lastAlert != null &&
      now.difference(lastAlert) < const Duration(minutes: 10)) {
    return;
  }

  alertHistory[id] = now;
  HapticFeedback.heavyImpact();

  final distanceText = nearestDistance < .1
      ? (nearestDistance * 1000).round().toString() + ' m'
      : nearestDistance.toStringAsFixed(2) + ' km';

  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(
      SnackBar(
        behavior: SnackBarBehavior.floating,
        duration: const Duration(seconds: 5),
        content: Row(
          children: [
            const Icon(
              Icons.notifications_active_rounded,
              color: Colors.white,
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                'Nearby bus: ' +
                    nearest['bus_id'].toString() +
                    ' · ' +
                    distanceText +
                    ' away',
              ),
            ),
          ],
        ),
      ),
    );
}

 double _movedLastMinutes(String id,{int minutes=5}){
  final points=history[id]??[];
  final times=historyTimes[id]??[];
  if(points.length<2||times.length!=points.length)return 0;
  final cutoff=DateTime.now().subtract(Duration(minutes:minutes));
  var start=0;
  while(start<times.length-1&&times[start].isBefore(cutoff))start++;
  if(start>=points.length-1)return 0;
  final distance=const Distance();
  var total=0.0;
  for(var i=start+1;i<points.length;i++){
    total+=distance.as(LengthUnit.Kilometer,points[i-1],points[i]);
  }
  return total;
 }

 String? _routeForBus(dynamic bus)=>RouteCatalogue.busRoute(bus);

 dynamic _find(String id){for(final b in buses){if(b['bus_id'].toString()==id)return b;}return null;}
 void _center(dynamic b,bool select){
  final a=double.tryParse(b['latitude'].toString());
  final o=double.tryParse(b['longitude'].toString());
  if(a==null||o==null)return;

  if(select){
    _analytics('bus_selected', {'bus_id': b['bus_id'].toString()});
    final id=b['bus_id'].toString();
    final index=buses.indexWhere((item)=>item['bus_id'].toString()==id);

    if(index>0){
      setState((){
        selected=id;
        final picked=buses.removeAt(index);
        buses.insert(0,picked);
      });
    }else{
      setState(()=>selected=id);
    }
  }

  map.move(LatLng(a,o),16);
}

 void _clearBusSelection(){
  if(selected==null)return;
  final copy=List<dynamic>.from(buses);
  copy.sort((a,b){
    final da=double.tryParse(a['distance_km']?.toString()??'');
    final db=double.tryParse(b['distance_km']?.toString()??'');
    return (da??double.infinity).compareTo(db??double.infinity);
  });
  setState((){
    selected=null;
    buses=copy;
  });
}
 bool placeSearching=false;
 String? placeSearchError;
 bool placeSearchFinished=false;
 int _placeSearchGeneration=0;
 String _normalizePlace(String value)=>value.toLowerCase().replaceAll(RegExp(r'[^a-z0-9]+'),' ').trim()
   .replaceAll(RegExp(r'\b(?:chaar|char|4)\s*murti\b'),'char murti')
   .replaceAll(RegExp(r'\b(?:ek|1)\s*murti\b'),'ek murti')
   .replaceAll(RegExp(r'\b(?:chok|chawk)\b'),'chowk')
   .replaceAll(RegExp(r'\bsec\s*(?=\d)'),'sector ')
   .replaceAll(RegExp(r'\bcentre\b'),'center');
 int _editDistance(String a,String b){
   final d=List.generate(a.length+1,(i)=>List<int>.filled(b.length+1,0));
   for(var i=0;i<=a.length;i++)d[i][0]=i;
   for(var j=0;j<=b.length;j++)d[0][j]=j;
   for(var i=1;i<=a.length;i++){
     for(var j=1;j<=b.length;j++){
       var cost=[d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+(a[i-1]==b[j-1]?0:1)].reduce((x,y)=>x<y?x:y);
       if(i>1&&j>1&&a[i-1]==b[j-2]&&a[i-2]==b[j-1]&&d[i-2][j-2]+1<cost)cost=d[i-2][j-2]+1;
       d[i][j]=cost;
     }
   }
   return d[a.length][b.length];
 }
 double _wordScore(String q,String word){
   if(q==word)return 0;
   if(RegExp(r'\d').hasMatch(q)||RegExp(r'\d').hasMatch(word))return double.infinity;
   if(word.startsWith(q))return .1;
   if(q.length<4||word.length<4)return double.infinity;
   final max=q.length>=8?2:1;
   if((q.length-word.length).abs()>max)return double.infinity;
   final distance=_editDistance(q,word);
   return distance<=max?distance.toDouble():double.infinity;
 }
 double _placeScore(String q,String value){
   final n=_normalizePlace(value);
   if(q.isEmpty||n.isEmpty||q.length>120)return double.infinity;
   if(n==q)return 0;
   final words=q.split(' '),tokens=n.split(' ');
   if(n.startsWith(q)&&!words.any((w)=>RegExp(r'^\d+$').hasMatch(w)&&!tokens.contains(w)))return .1;
   if(n.contains(q)&&!words.any((w)=>RegExp(r'^\d+$').hasMatch(w)&&!tokens.contains(w)))return .2;
   double cost=0;
   for(final word in words){
     cost+=tokens.map((t)=>_wordScore(word,t)).reduce((x,y)=>x<y?x:y);
   }
   return cost<=(q.length~/4).clamp(1,3)?cost+.3:double.infinity;
 }
 double _bestPlaceScore(String q,List<String> names)=>names.map((n)=>_placeScore(q,n)).reduce((x,y)=>x<y?x:y);
 void _cancelPlaceSearch(){
   searchTimer?.cancel();
   _placeSearchGeneration++;
   placeSearching=false;
   placeSearchError=null;
   placeSearchFinished=false;
 }
 List<Map<String,dynamic>> _localSearchResults(String q){
   final places=<Map<String,dynamic>>[];
   for(final entry in mappedStops.entries){
     final name=entry.key;
     final alias=name.contains('Chaar Murti')?'char murti chowk gaur chowk 4 murti':name.contains('Ek Murti')?'ek murti chowk 1 murti':name.contains('Airport Surface')?'Jewar Airport Noida International Airport':name.contains('Botanical Garden')?'Botanical Garden Metro Station':'';
     final score=_bestPlaceScore(q,[name,alias]);
     if(score.isFinite)places.add({'kind':'stop','name':name,'latitude':entry.value.latitude,'longitude':entry.value.longitude,'score':score});
   }
   for(final place in searchPlaces){
     final name=place[0].toString();
     final score=_placeScore(q,name);
     if(score.isFinite&&!places.any((p)=>_normalizePlace(p['name'].toString()).contains(_normalizePlace(name))))places.add({'kind':'place','name':name,'latitude':place[1],'longitude':place[2],'score':score});
   }
   places.sort((a,b)=>(a['score'] as double).compareTo(b['score'] as double));
   return places.take(7).toList();
 }
 void _search(String v) {
   _cancelPlaceSearch();
   final generation=_placeSearchGeneration;
   final query=_normalizePlace(v);
   if(query.length<2){setState(()=>suggestions=[]);return;}
   setState((){suggestions=_localSearchResults(query);placeSearching=true;});
   searchTimer=Timer(const Duration(milliseconds:400),() async {
     try{
       final response=await http.get(Uri.parse(api+'/api/search-location?q='+Uri.encodeQueryComponent(v.trim())),headers:await _appHeaders()).timeout(const Duration(seconds:13));
       if(!mounted||generation!=_placeSearchGeneration)return;
       if(response.statusCode!=200)throw _TrackingFailure('Online place search is temporarily unavailable.');
       final data=jsonDecode(response.body);
       if(data is! Map || data['results'] is! List)throw const FormatException('Invalid search results');
       final local=_localSearchResults(query);
       final names=local.map((item)=>_normalizePlace(item['name'].toString())).toSet();
       final merged=<dynamic>[...local];
       for(final item in (data['results'] as List? ?? [])){
         final name=item['name']?.toString().trim()??'';
         final lat=double.tryParse(item['latitude'].toString()),lon=double.tryParse(item['longitude'].toString());
         if(item['kind']=='route'||name.isEmpty||lat==null||lon==null||!(lat>=28.10&&lat<=28.80&&lon>=77.20&&lon<=77.75)||!names.add(_normalizePlace(name)))continue;
         merged.add(item);
       }
       setState((){suggestions=merged.take(9).toList();placeSearchFinished=data['degraded']!=true;if(data['degraded']==true)placeSearchError='Online search partially unavailable. Showing available results.';});
     }catch(_){
       if(mounted&&generation==_placeSearchGeneration)setState((){suggestions=_localSearchResults(query);placeSearchError='Online search unavailable. Local matches are still available if found.';});
     }finally{
       if(mounted&&generation==_placeSearchGeneration)setState(()=>placeSearching=false);
     }
   });
 }

 Future<void> _recordSearchArea(double lat,double lon) async {
  if(!lat.isFinite||!lon.isFinite||lat.abs()>90||lon.abs()>180)return;
  double cell(double v)=>(v/.05).round()*5/100;
  try {
    await http.post(Uri.parse(api+'/api/analytics/search-area'),
      headers: {'Content-Type':'application/json'},
      body:jsonEncode({'latitude':cell(lat),'longitude':cell(lon),'source':'android'})).timeout(const Duration(seconds:5));
  } catch (_) {}
 }
 Future<void> _pick(dynamic x)async{_cancelPlaceSearch();unawaited(_analytics('place_search', {'place': x['name'].toString()}));final a=double.tryParse(x['latitude'].toString()),o=double.tryParse(x['longitude'].toString());if(a==null||o==null)return;unawaited(_recordSearchArea(a,o));search.text=x['name'].toString();FocusScope.of(context).unfocus();setState(()=>suggestions=[]);await _set(LatLng(a,o),x['name'].toString(),true);}
 void _tap(TapPosition _,LatLng p){
  if(movePin){
    _set(p,'Selected map location',true);
    setState(()=>movePin=false);
    _actionFeedback('Pin moved. Checking nearby buses.',success:true);
    return;
  }
  _clearBusSelection();
}
 bool _savingFavourite=false;
 Future<void> _fav(String id,{bool undo=false}) async {
  if(_savingFavourite)return;
  _savingFavourite=true;
  final existed=favs.contains(id);
  final next=Set<String>.from(favs);
  existed?next.remove(id):next.add(id);
  try{
    final prefs=await SharedPreferences.getInstance();
    if(!await prefs.setStringList('favs',next.toList()))throw Exception('Could not save');
    if(!mounted)return;
    setState(()=>favs=next);
    unawaited(_analytics(existed?'favorite_removed':'favorite_added',{'bus_id':id}));
    _actionFeedback(undo?'Favourite change undone.':existed?'Bus removed from favourites.':'Bus saved to favourites.',success:true,
      action:undo?null:SnackBarAction(label:'Undo',onPressed:(){if(favs.contains(id)!=existed)unawaited(_fav(id,undo:true));}));
  }catch(_){_actionFeedback('Could not save favourites. Please retry.');}
  finally{_savingFavourite=false;}
 }
 void _follow(dynamic b){if(_playbackBus!=null)_stopPlayback();final id=b['bus_id'].toString();unawaited(_analytics('bus_follow_toggled', {'bus_id':id, 'following':followed!=id}));setState(() { followed=followed==id?null:id; following=followed!=null; });_center(b,true);}
 void _trail(dynamic b){unawaited(_analytics('movement_trail_opened', {'bus_id':b['bus_id'].toString()}));final p=history[b['bus_id'].toString()]??[];if(p.length<2){_info('Trail needs a few refreshes first.');return;}setState(()=>trail=List<LatLng>.from(p));map.fitCamera(CameraFit.coordinates(coordinates:trail,padding:const EdgeInsets.all(45)));}
 Timer? _playbackTimer;
 List<LatLng> _playbackPoints=[];
 int _playbackIndex=0;
 String? _playbackBus;
 void _stopPlayback(){
  _playbackTimer?.cancel();_playbackTimer=null;
  if(mounted)setState((){_playbackBus=null;_playbackPoints=[];_playbackIndex=0;});
 }
 void _resumePlayback(){
  if(_playbackTimer!=null||_playbackPoints.length<2)return;
  if(_playbackIndex>=_playbackPoints.length-1)_playbackIndex=0;
  map.move(_playbackPoints[_playbackIndex],16);
  setState((){
    _playbackTimer=Timer.periodic(const Duration(milliseconds:450),(timer){
      if(!mounted||_wasBackgrounded||_playbackIndex>=_playbackPoints.length-1){timer.cancel();_playbackTimer=null;if(mounted)setState((){});return;}
      setState((){
        _playbackIndex++;
        if(_playbackIndex>=_playbackPoints.length-1){timer.cancel();_playbackTimer=null;}
      });
      map.move(_playbackPoints[_playbackIndex],16);
    });
  });
 }
 void _play(dynamic b){
  final id=b['bus_id'].toString();
  unawaited(_analytics('playback_opened',{'bus_id':id}));
  final p=history[id]??[];
  if(p.length<2){_info('Playback needs at least 2 recorded positions. Available GPS fixes: ${p.length}.');return;}
  _playbackTimer?.cancel();_playbackTimer=null;
  setState((){following=false;followed=null;_playbackBus=id;_playbackPoints=List<LatLng>.from(p);_playbackIndex=0;});
  _resumePlayback();
 }
 Widget _playbackControls(){
  final playing=_playbackTimer!=null,complete=_playbackIndex>=_playbackPoints.length-1;
  return Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
    Text('Recorded GPS playback · $_playbackBus',style:const TextStyle(fontWeight:FontWeight.bold)),
    Semantics(liveRegion:true,child:Text(playing?'Playing recorded fixes':complete?'Playback complete':'Paused')),
    LinearProgressIndicator(value:_playbackIndex/(_playbackPoints.length-1)),
    Text('Fix ${_playbackIndex+1} of ${_playbackPoints.length} · Replay time ${(_playbackIndex*.45).toStringAsFixed(1)} s'),
    Wrap(spacing:8,children:[
      TextButton(onPressed:(){if(playing){_playbackTimer?.cancel();setState(()=>_playbackTimer=null);}else{_resumePlayback();}},child:Text(playing?'Pause':complete?'Replay':'Resume')),
      TextButton(onPressed:(){_playbackTimer?.cancel();_playbackTimer=null;setState(()=>_playbackIndex=0);_resumePlayback();},child:const Text('Restart')),
      TextButton(onPressed:_stopPlayback,child:const Text('Exit playback'))
    ])
  ])));
 }
 void _eta(dynamic b){unawaited(_analytics('eta_requested', {'bus_id':b['bus_id'].toString()}));final minutes=int.tryParse(b['eta_minutes']?.toString()??'');final status=(b['eta_status']??'').toString();final next=(b['likely_next_stop']??b['likely_towards']??'next stop').toString();final last=(b['last_passed_stop']??b['last_stop']??'unavailable').toString();if(status=='not_ahead'){_info('This bus is not currently heading toward the selected location.');return;}if(minutes==null){_info('Last passed stop: '+last+'\\nNext stop: '+next+'\\nETA unavailable. '+(b['eta_label']??'Recent movement data is not sufficient for a reliable estimate.').toString());return;}_info('Last passed stop: '+last+'\\nNext stop: '+next+'\\nEstimated arrival: '+minutes.toString()+' min\\n'+(b['eta_label']??'Based on recent GPS movement.').toString());}
 Future<void> _share(dynamic b) async {
  final id=b['bus_id'].toString();
  final url=Uri.https('noidabus.netlify.app','/',{'bus':id}).toString();
  try{
    await Clipboard.setData(ClipboardData(text:url));
    unawaited(_analytics('bus_shared', {'bus_id':id}));
    _actionFeedback('Tracking link copied to clipboard.');
  }catch(_){if(mounted)_info('Could not copy. Tracking link: '+url);}
 }
 bool interactionHaptics=false;
 void _actionFeedback(String message, {SnackBarAction? action, bool success=false}) {
  if(!mounted)return;
  if(success && interactionHaptics) unawaited(HapticFeedback.selectionClick());
  ScaffoldMessenger.of(context).hideCurrentSnackBar();
  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content:Text(message),action:action));
 }
 void _report(dynamic b){
  unawaited(_analytics('report_opened', {'bus_id':b['bus_id'].toString()}));
  String? issue;
  String? failure;
  bool sending=false, sent=false;
  Map<String,dynamic>? receipt;
  showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isDismissible: false,
    enableDrag: false,
    isScrollControlled:true,
    builder: (c) => StatefulBuilder(builder:(sheetContext,setSheetState)=>PopScope(
      canPop: !sending,
      child: SafeArea(child: SingleChildScrollView(child: Padding(
        padding:const EdgeInsets.all(16),
        child:Column(mainAxisSize:MainAxisSize.min, crossAxisAlignment:CrossAxisAlignment.stretch,children:[
          Text('Report ${b['bus_id']}',style:const TextStyle(fontSize:20,fontWeight:FontWeight.w800)),
          const Text('Your selected issue and bus ID will be sent to the project team.'),
          if(!sent) for(final option in ['Not moving','Wrong location','Already passed','Crowded'])
            ListTile(leading:Icon(issue==option?Icons.radio_button_checked:Icons.radio_button_unchecked),
              title:Text(option), enabled:!sending, selected:issue==option,
              onTap:()=>setSheetState((){issue=option;failure=null;})),
          if(sending) const Semantics(liveRegion:true,child:ListTile(leading:CircularProgressIndicator(),title:Text('Submitting report…'))),
          if(failure!=null) Semantics(liveRegion:true,child:Text(failure!)),
          if(sent) const Semantics(liveRegion:true,child:ListTile(leading:Icon(Icons.check_circle_outline),title:Text('Report received. Thank you.'))),
          if(sent && receipt!=null) _receiptDetails(receipt!),
          if(!sent) FilledButton(
            onPressed:sending||issue==null?null:() async {
              final chosen=issue!;
              setSheetState((){sending=true;failure=null;});
              try{
                final accepted=await _submitBusReport(b,chosen);
                if(interactionHaptics)unawaited(HapticFeedback.selectionClick());
                if(sheetContext.mounted)setSheetState((){sending=false;sent=true;receipt=accepted;});
              }catch(_){
                if(sheetContext.mounted)setSheetState((){sending=false;failure='Could not send report. Your selection is retained; retry when connected.';});
              }
            },child:Text(sending?'Sending…':failure!=null?'Retry report':'Submit report')),
          TextButton(onPressed:sending?null:()=>Navigator.pop(c),child:Text(sent?'Done':'Cancel'))
        ]),
      ))),
    )),
  );
 }

 Future<Map<String,dynamic>> _submitBusReport(dynamic bus, String issue) async {
    final response = await http.post(
      Uri.parse(api + '/api/report'),
      headers: await _appHeaders({'Content-Type': 'application/json', 'Accept': 'application/json'}),
      body: jsonEncode({
        'bus_id': bus['bus_id'].toString(),
        'report_type': issue=='Crowded'?'occupancy':issue.toLowerCase().replaceAll(' ', '_'),
        'value': issue=='Crowded'?'crowded':'',
        'note': 'Submitted from Android app',
        'consent': 'yes',
        'time': DateTime.now().toIso8601String(),
      }),
    ).timeout(const Duration(seconds: 25));
    final data = jsonDecode(response.body);
    if (response.statusCode < 200 || response.statusCode >= 300 || data is! Map<String, dynamic> || data['success'] != true) {
      throw Exception('Report submission failed');
    }
    unawaited(_analytics('report_submitted', {'bus_id': bus['bus_id'].toString(), 'report_type': issue}));
    return data;
 }
 Widget _receiptDetails(Map<String,dynamic> data){
  final reference=data['reference']?.toString()??'';
  if(!RegExp(r'^[a-f0-9]{32}
 void _info(String s){if(!mounted)return;showDialog(context:context,builder:(c)=>AlertDialog(title:const Text('Noida Bus Tracker'),content:Text(s),actions:[TextButton(onPressed:()=>Navigator.pop(c),child:const Text('OK'))]));}
 void _openFavourites() {
  unawaited(_analytics('favorites_opened'));
  final favouriteBuses = buses.where(
    (b) => favs.contains(b['bus_id'].toString()),
  ).toList();

  showModalBottomSheet(
    context: context,
    showDragHandle: true,
    builder: (c) => SafeArea(
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          const Text(
            'Favourite buses',
            style: TextStyle(fontSize: 21, fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 8),
          if (favs.isEmpty)
            const Padding(
              padding: EdgeInsets.all(24),
              child: Text('No saved buses yet.'),
            ),
          for(final id in favs.where((id)=>!favouriteBuses.any((b)=>b['bus_id'].toString()==id))) ListTile(leading:const Icon(Icons.bookmark_outline),title:Text(id),subtitle:const Text('Outside current search or GPS unavailable')),
          ...favouriteBuses.map(
            (b) => ListTile(
              leading: const Icon(Icons.directions_bus_outlined),
              title: Text(b['bus_id'].toString()),
              subtitle: Text((b['distance_km'] ?? '?').toString() + ' km away'),
              onTap: () {
                Navigator.pop(c);
                _center(b, true);
              },
            ),
          ),
        ],
      ),
    ),
  );
}

 Future<void> _openWebsitePage(String page) async {
  final uri = Uri.parse('https://noidabus.netlify.app/' + page);
  try {
    final opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!opened && mounted) _info('Could not open the page. Website address: ' + uri.toString());
  } catch (_) {
    if (mounted) _info('Could not open the page. Website address: ' + uri.toString());
  }
 }

 Future<void> _shareDemandFromFix(double lat, double lon) async {
  // No extra dialog or notification: use an explicit saved preference.
  if (!mounted || !shareGpsArea || _wasBackgrounded || !lat.isFinite ||
      !lon.isFinite || lat.abs()>90 || lon.abs()>180) return;
  try {
    final visitor = analyticsVisitorId;
    if (visitor == null || visitor.isEmpty) return;
    double cell(double v) => (v / .05).round() * 5 / 100;
    final headers = await _appHeaders({'Content-Type': 'application/json'});
    if (!mounted || !shareGpsArea || _wasBackgrounded) return;
    await http.post(Uri.parse(api + '/api/analytics/location-demand'),
      headers: headers,
      body: jsonEncode({'latitude': cell(lat), 'longitude': cell(lon),
        'visitor_id': visitor, 'source': 'android', 'consent': true}),
    ).timeout(const Duration(seconds: 10));
  } catch (_) {}
 }

 Future<void> _feedback() async {
  unawaited(_analytics('feedback_opened'));
  final messageController = TextEditingController();
  String rating = '5';
  String type = 'general';
  String status = '';
  bool sending = false;

  await showDialog<void>(
    context: context,
    builder: (dialogContext) => StatefulBuilder(
      builder: (context, setDialogState) => AlertDialog(
        title: const Text('Feedback & suggestions'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              DropdownButtonFormField<String>(
                initialValue: rating,
                decoration: const InputDecoration(labelText: 'Rating'),
                items: const [
                  DropdownMenuItem(value: '5', child: Text('5 · Excellent')),
                  DropdownMenuItem(value: '4', child: Text('4 · Good')),
                  DropdownMenuItem(value: '3', child: Text('3 · Okay')),
                  DropdownMenuItem(value: '2', child: Text('2 · Poor')),
                  DropdownMenuItem(value: '1', child: Text('1 · Very poor')),
                ],
                onChanged: sending ? null : (value) { if (value != null) setDialogState(() => rating = value); },
              ),
              const SizedBox(height: 10),
              DropdownButtonFormField<String>(
                initialValue: type,
                decoration: const InputDecoration(labelText: 'Category'),
                items: const [
                  DropdownMenuItem(value: 'general', child: Text('General')),
                  DropdownMenuItem(value: 'location', child: Text('Location / map')),
                  DropdownMenuItem(value: 'bus-data', child: Text('Bus data / accuracy')),
                  DropdownMenuItem(value: 'performance', child: Text('Speed / performance')),
                  DropdownMenuItem(value: 'bug', child: Text('Bug or problem')),
                  DropdownMenuItem(value: 'other', child: Text('Other')),
                ],
                onChanged: sending ? null : (value) { if (value != null) setDialogState(() => type = value); },
              ),
              const SizedBox(height: 10),
              TextField(
                controller: messageController,
                maxLength: 1500,
                minLines: 3,
                maxLines: 6,
                decoration: const InputDecoration(
                  labelText: 'Your feedback',
                  hintText: 'What should we improve?',
                  border: OutlineInputBorder(),
                ),
              ),
              if (status.isNotEmpty) Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Text(status, style: TextStyle(color: status.startsWith('Sent') ? Colors.green : Colors.red, fontSize: 12)),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: sending ? null : () => Navigator.pop(dialogContext),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: sending ? null : () async {
              final message = messageController.text.trim();
              if (message.isEmpty) {
                setDialogState(() => status = 'Enter a suggestion before sending.');
                return;
              }
              setDialogState(() { sending = true; status = 'Sending…'; });
              try {
                final response = await http.post(
                  Uri.parse(api + '/api/feedback'),
                  headers: await _appHeaders({'Content-Type': 'application/json', 'Accept': 'application/json'}),
                  body: jsonEncode({
                    'rating': rating,
                    'feedback_type': type,
                    'message': message,
                    'time': DateTime.now().toIso8601String(),
                  }),
                ).timeout(const Duration(seconds: 25));
                final data = jsonDecode(response.body);
                if (response.statusCode < 200 || response.statusCode >= 300 || data is! Map<String, dynamic> || data['success'] != true) {
                  throw Exception(data is Map<String, dynamic> ? data['detail']?.toString() : 'Feedback submission failed');
                }
                unawaited(_analytics('feedback_submitted', {'feedback_type': type, 'rating': rating}));
                if (dialogContext.mounted) Navigator.pop(dialogContext);
                if (mounted) {
                  if(interactionHaptics)unawaited(HapticFeedback.selectionClick());
                  showDialog<void>(context:context,builder:(c)=>AlertDialog(title:const Text('Feedback received'),content:SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,children:[const Icon(Icons.check_circle_outline,size:48),const Text('Thank you for helping improve the tracker.'),_receiptDetails(data)])),actions:[TextButton(onPressed:()=>Navigator.pop(c),child:const Text('Done'))]));
                }
              } catch (_) {
                if(dialogContext.mounted) setDialogState(() { sending = false; status = 'Could not send feedback. Your message is retained; try again.'; });
              }
            },
            child: Text(sending ? 'Sending…' : 'Send feedback'),
          ),
        ],
      ),
    ),
  );

  messageController.dispose();
 }

 void _settings() {
  unawaited(_analytics('settings_opened'));
  var currentDark = widget.dark;
  var palette = widget.palette;
  var alertsEnabled = nearbyAlerts;
  var hapticsEnabled=interactionHaptics;
  var areaEnabled = shareGpsArea;

  showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (sheetContext) {
      return StatefulBuilder(
        builder: (context, setSheetState) {
          return SafeArea(
            child: SingleChildScrollView(child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Padding(
                  padding: EdgeInsets.fromLTRB(20, 12, 20, 8),
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: Text(
                      'App settings',
                      style: TextStyle(
                        fontSize: 21,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                ),
                ListTile(
                  leading: Icon(
                    currentDark
                        ? Icons.dark_mode
                        : Icons.light_mode_outlined,
                  ),
                  title: const Text('Dark mode'),
                  subtitle: Text(currentDark ? 'On' : 'Off'),
                  trailing: Switch(
                    value: currentDark,
                    onChanged: (value) {
                      setSheetState(() => currentDark = value);
                      widget.toggle();
                    },
                  ),
                ),
                Padding(padding: const EdgeInsets.fromLTRB(20,8,20,12),
                  child: DropdownButtonFormField<String>(
                    initialValue: palette,
                    decoration: const InputDecoration(labelText:'Colour palette',border:OutlineInputBorder()),
                    items: [for(final item in appPalettes.entries) DropdownMenuItem(value:item.key,
                      child: Row(mainAxisSize:MainAxisSize.min,children:[
                        Icon(Icons.circle,color:item.value,size:20),const SizedBox(width:12),Text(item.key)]))],
                    onChanged:(value){if(value!=null){setSheetState(()=>palette=value);widget.choose(value);}},
                  )),
                SwitchListTile(
                  value: alertsEnabled,
                  secondary: const Icon(Icons.notifications_active_outlined),
                  title: const Text('Nearby bus alerts'),
                  subtitle: Text(
                    alertsEnabled
                        ? 'Alert when a bus comes within 1 km'
                        : 'Turn on to get nearby bus alerts',
                  ),
                  onChanged: (value) async {
                    setSheetState(() => alertsEnabled = value);
                    final prefs = await SharedPreferences.getInstance();
                    await prefs.setBool('nearby_alerts', value);
                    if (mounted) {
                      setState(() => nearbyAlerts = value);
                      if (value && buses.isNotEmpty) _checkNearbyAlert(buses);
                    }
                  },
                ),
                SwitchListTile(value:hapticsEnabled,secondary:const Icon(Icons.vibration),title:const Text('Interaction haptics'),subtitle:const Text('Optional light vibration for successful manual actions'),onChanged:(value) async {
                  final prefs=await SharedPreferences.getInstance();
                  if(!await prefs.setBool('interaction_haptics',value)||!mounted)return;
                  if(sheetContext.mounted)setSheetState(()=>hapticsEnabled=value);
                  setState(()=>interactionHaptics=value);
                  _actionFeedback('Haptic preference saved.');
                }),
                ListTile(
                  leading: const Icon(Icons.feedback_outlined),
                  title: const Text('Feedback & suggestions'),
                  subtitle: const Text('Send ideas or report app problems'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    _feedback();
                  },
                ),
                SwitchListTile(
                  secondary: const Icon(Icons.location_searching_outlined),
                  title: const Text('Share approximate GPS area'),
                  subtitle: const Text('Optional: share a broad ~5 km area for coverage analytics when using current location. No background location tracking.'),
                  value: areaEnabled,
                  onChanged: (value) async {
                    setSheetState(() => areaEnabled = value);
                    await _setGpsAreaSharing(value);
                  },
                ),
                ListTile(
                  leading: const Icon(Icons.privacy_tip_outlined),
                  title: const Text('Privacy notice'),
                  subtitle: const Text('Analytics, location and data controls'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    _openWebsitePage('privacy.html');
                  },
                ),
                ListTile(
                  leading: const Icon(Icons.gavel_outlined),
                  title: const Text('Terms of use'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    _openWebsitePage('terms.html');
                  },
                ),
                ListTile(
                  leading: const Icon(Icons.storage_outlined),
                  title: const Text('Data sources'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    _openWebsitePage('data-sources.html');
                  },
                ),
                ListTile(
                  leading: const Icon(Icons.accessibility_new_outlined),
                  title: const Text('Accessibility'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    _openWebsitePage('accessibility.html');
                  },
                ),
                ListTile(
                  leading: const Icon(Icons.cookie_outlined),
                  title: const Text('Cookies & storage'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    _openWebsitePage('cookies.html');
                  },
                ),
                const ListTile(
                  leading: Icon(Icons.insights_outlined),
                  title: Text('Usage analytics'),
                  subtitle: Text('Always on. Records app activity, device details and approximate network area. See the privacy notice for details.'),
                ),
                ListTile(
                  leading: const Icon(Icons.info_outline),
                  title: const Text('About'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    _info(
                      'Independent project by a curious BTech student.\n'
                      'Live GPS data: MARGDARSHI · UPSRTC.',
                    );
                  },
                ),
                const SizedBox(height: 10),
              ],
            )),
          );
        },
      );
    },
  );
}

 @override
 Widget build(BuildContext context) {
  if (maintenanceMode) return _maintenancePage();
  return Scaffold(
    appBar: AppBar(
      leading: Padding(padding: const EdgeInsets.fromLTRB(14, 8, 0, 8),
        child: Image.asset('assets/brand.png', fit: BoxFit.contain, excludeFromSemantics: true)),
      titleSpacing: 12,
      title: const Text(
        'Noida Bus Tracker',
        maxLines: 1,
        softWrap: false,
        overflow: TextOverflow.visible,
        style: TextStyle(
          fontWeight: FontWeight.w800,
          fontSize: 18,
        ),
      ),
      actions: [
        PopupMenuButton<String>(
          tooltip: 'Menu',
          onSelected: (value) {
            if (value == 'routes') _openRoutes();
            if (value == 'favourites') _openFavourites();
            if (value == 'settings') _settings();
            if (value == 'community') _openWebsitePage('reports.html');
          },
          itemBuilder: (context) => const [
            PopupMenuItem(
              value: 'routes',
              child: Text('Routes & stops'),
            ),
            PopupMenuItem(
              value: 'favourites',
              child: Text('Favourite buses'),
            ),
            PopupMenuItem(
              value: 'settings',
              child: Text('Settings'),
            ),
            PopupMenuItem(value:'community',child:Text('What’s new & feedback status')),
          ],
        ),
      ],
    ),
    body: RefreshIndicator(
      onRefresh: _load,
      child: LayoutBuilder(
        builder: (context, constraints) {
          final compact = constraints.maxWidth < 900;
          final content = <Widget>[
            NearbyBoard(openFleet:_openFleet,openRoutes:_openRoutes,count:buses.length,radius:lastSearchRadius,checked:refreshed!=null),
            const SizedBox(height: 14),
            RouteReveal(milliseconds: 420, child: _searchCard()),
            const SizedBox(height: 12),
            if (compact) ...[
              RouteReveal(milliseconds: 460, child: _mapCard()),
              const SizedBox(height: 12),
              _locationCard(),
            ] else Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(flex: 3, child: RouteReveal(child: _mapCard())),
              const SizedBox(width: 12),
              Expanded(flex: 2, child: _locationCard()),
            ]),
            const SizedBox(height: 14),
            if(_playbackBus!=null) _playbackControls(),
            _header(),
            if(followed!=null && following) ListTile(leading:const Icon(Icons.gps_fixed),title:Text('Following $followed'),subtitle:const Text('Map follows available GPS updates'),trailing:TextButton(onPressed:()=>setState((){followed=null;following=false;}),child:const Text('Stop'))),
            if (error != null) _error(),
            if (loading && buses.isEmpty)
              const Padding(padding: EdgeInsets.all(20), child: Center(child: TransitLoader(label: 'Finding live electric buses…'))),
            if (loading && buses.isNotEmpty)
              const Padding(padding: EdgeInsets.symmetric(vertical: 6),child: Center(child: TransitLoader(label: 'Refreshing bus positions', compact: true))),
            if (!loading && buses.isEmpty && error == null) _empty(),
            for (final bus in buses)
              RouteReveal(key: ValueKey(bus['bus_id']), child: _card(bus)),
            const SizedBox(height: 18),
            const Text(
              'Independent project. Not a government website.\n'
              'Live GPS data sourced from MARGDARSHI · UPSRTC.',
              textAlign: TextAlign.center,
              style: TextStyle(
                color: Color(0xFF6B7280),
                fontSize: 11,
                height: 1.5,
              ),
            ),
          ];

          return ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 30),
            children: content,
          );
        },
      ),
    ),
  );
}

 Widget _locationCard() {
  return Card(
    elevation: 0,
    margin: EdgeInsets.zero,
    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
    child: Padding(
      padding: const EdgeInsets.fromLTRB(18, 18, 18, 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 42,
                height: 42,
                decoration: BoxDecoration(
                  color: const Color(0xFFE8E6FF),
                  borderRadius: BorderRadius.circular(14),
                ),
                child: const Icon(Icons.my_location_rounded, color: Color(0xFF5845AA)),
              ),
              const SizedBox(width: 12),
              const Expanded(
                child: Text(
                  'Find buses near you',
                  style: TextStyle(fontSize: 21, fontWeight: FontWeight.w800),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 11),
            decoration: BoxDecoration(
              color: Theme.of(context).colorScheme.surfaceContainerHighest,
              borderRadius: BorderRadius.circular(15),
            ),
            child: Row(
              children: [
                const Icon(Icons.place_outlined, size: 20),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    locationLabel,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          SizedBox(
            width: double.infinity,
            height: 52,
            child: FilledButton.icon(
              onPressed: locating ? null : _location,
              icon: locating
                  ? const TransitLoader(label: 'Finding your location', compact: true)
                  : const Icon(Icons.my_location_rounded),
              label: Text(locating ? 'Finding your location…' : 'Use current location'),
            ),
          ),
          CheckboxListTile(
            contentPadding: EdgeInsets.zero,
            dense: true,
            controlAffinity: ListTileControlAffinity.leading,
            value: shareGpsArea,
            title: const Text('Share broad GPS area for bus coverage (optional)', style: TextStyle(fontSize: 12)),
            subtitle: const Text('About 5 km, only when you use current location.', style: TextStyle(fontSize: 11)),
            onChanged: locating ? null : (value) => _setGpsAreaSharing(value == true),
          ),
          if (permissionBlocked)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: SizedBox(
                width: double.infinity,
                child: OutlinedButton.icon(
                  onPressed: Geolocator.openAppSettings,
                  icon: const Icon(Icons.settings_outlined),
                  label: const Text('Open app settings'),
                ),
              ),
            ),
          const SizedBox(height: 10),
          Row(
            children: [
              const Icon(Icons.radar_rounded, size: 18),
              const SizedBox(width: 7),
              const Text('Search radius', style: TextStyle(fontWeight: FontWeight.w600)),
              const Spacer(),
              DropdownButtonHideUnderline(
                child: DropdownButton<double>(
                  value: radius,
                  items: const [
                    DropdownMenuItem(value: 1, child: Text('1 km')),
                    DropdownMenuItem(value: 3, child: Text('3 km')),
                    DropdownMenuItem(value: 5, child: Text('5 km')),
                    DropdownMenuItem(value: 10, child: Text('10 km')),
                    DropdownMenuItem(value: 15, child: Text('15 km')),
                  ],
                  onChanged: (value) {
                    if (value == null) return;
                    setState(() => radius = value);
                    _load();
                  },
                ),
              ),
            ],
          ),
        ],
      ),
    ),
  );
}

 Widget _searchCard(){return Card(elevation:0,shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(20)),child:Column(children:[Padding(padding:const EdgeInsets.fromLTRB(15,5,8,5),child:Row(children:[const Icon(Icons.search_rounded),const SizedBox(width:8),Expanded(child:TextField(controller:search,onChanged:_search,decoration:const InputDecoration(hintText:'Search stops, sectors or local places…',border:InputBorder.none))),if(search.text.isNotEmpty)IconButton(onPressed:(){_cancelPlaceSearch();search.clear();setState(()=>suggestions=[]);},icon:const Icon(Icons.close))])),AnimatedSize(duration: motionTime(context, 200), alignment: Alignment.topCenter, child: Column(children: [...suggestions.map((x)=>ListTile(leading:const Icon(Icons.place_outlined),title:Text(x['name'].toString()),subtitle:(x['score'] is num && x['score']>=1)?const Text('Closest match · Local place'):x['kind']=='stop'?const Text('Mapped stop'):null,onTap:()=>_pick(x))), if(placeSearching) const ListTile(leading:SizedBox(width:18,height:18,child:CircularProgressIndicator(strokeWidth:2)),title:Text('Searching nearby places…')), if(placeSearchError!=null) ListTile(leading:const Icon(Icons.cloud_off_outlined),title:Text(placeSearchError!),trailing:TextButton(onPressed:()=>_search(search.text),child:const Text('Retry'))), if(placeSearchFinished && suggestions.isEmpty && !placeSearching) const ListTile(leading:Icon(Icons.search_off),title:Text('No matching place found'),subtitle:Text('Try a nearby stop, sector or a shorter name.')) ])) ]));}
 Widget _mapCard() {
  final markers = <Marker>[];
  Widget animatedBuses(double t) {
    final busMarkers=<Marker>[];
  for (final bus in buses) {
    final lat = double.tryParse(bus['latitude'].toString());
    final lon = double.tryParse(bus['longitude'].toString());

    if (lat == null || lon == null) continue;

    final id = bus['bus_id'].toString();
    final isSelected = id == selected;

    final end=LatLng(lat,lon);
    final old=previousFixes[id];
    final age=double.tryParse("${bus['gps_age_seconds']}")??999;
    final stale=error!=null || age>120 || bus['data_stale']==true || bus['vehicle_status']=='no_signal';
    final stationary=bus['vehicle_status']=='stationary';
    final interpolate=!stale && !stationary && old!=null && const Distance()(old,end)<1000;
    final point=interpolate ? LatLng(old.latitude+(lat-old.latitude)*t,old.longitude+(lon-old.longitude)*t) : end;
    final packet=double.tryParse("${bus['gps_heading'] ?? bus['heading']}");
    final bearing=packet!=null && packet.isFinite && packet>=0 && packet<=360 ? packet :
      interpolate && const Distance()(old,end)>5 ? const Distance().bearing(old,end) : 0.0;
    busMarkers.add(
      Marker(
        point: point,
        width: 108, height: 108, rotate: true,
        child: GestureDetector(
          onTap: () => _center(bus, true),
          child: CoachView(selected: isSelected,
            bearing: bearing,
            status: stale ? 'Last known' : stationary ? 'Stationary' : 'Fresh GPS'),
        ),
      ),
    );
  }

    return MarkerLayer(markers:busMarkers);
  }
  final active = selected==null?null:_find(selected!);
  markers.add(
    Marker(
      point: location,
      width: 40,
      height: 40,
      child: Container(
        decoration: BoxDecoration(
          color: const Color(0xFF2563EB),
          shape: BoxShape.circle,
          border: Border.all(
            color: Colors.white,
            width: 4,
          ),
        ),
        child: const Icon(
          Icons.my_location_rounded,
          color: Colors.white,
          size: 18,
        ),
      ),
    ),
  );

  if (stops) {
    for (final stop in mappedStops.entries) {
      markers.add(
        Marker(
          point: stop.value,
          width: 32,
          height: 32,
          child: Tooltip(
            message: stop.key,
            child: const Icon(
              Icons.location_on,
              color: Color(0xFFB45309),
              size: 27,
            ),
          ),
        ),
      );
    }
  }

  return Card(
    elevation: 0,
    shape: RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(24),
    ),
    clipBehavior: Clip.antiAlias,
    child: Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 6, 7),
          child: Row(
            children: [
              const Expanded(
                child: Text(
                  'LIVE MAP',
                  style: TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              Tooltip(
                message: showRoutes ? 'Hide routes' : 'Show routes',
                child: IconButton(
                  onPressed: () {
                    if (routeData.isEmpty) unawaited(_loadRoutes());
                    setState(() { showRoutes = !showRoutes; selectedRouteId = null; });
                  },
                  icon: AnimatedSwitcher(duration: motionTime(context), child: Icon(showRoutes ? Icons.alt_route : Icons.route_outlined, key: ValueKey(showRoutes))),
                ),
              ),
              Tooltip(
                message: stops ? 'Hide stops' : 'Show stops',
                child: IconButton(
                  onPressed: () => setState(() => stops = !stops),
                  icon: Icon(
                    stops
                        ? Icons.visibility
                        : Icons.location_on_outlined,
                  ),
                ),
              ),
              Tooltip(
                message: 'Use my location',
                child: IconButton(
                  onPressed: _location,
                  icon: const Icon(Icons.my_location),
                ),
              ),
              Tooltip(
                message: movePin ? 'Finish choosing location' : 'Move location pin',
                child: IconButton(
                  onPressed: () => setState(() => movePin = !movePin),
                  icon: Icon(
                    movePin
                        ? Icons.pin_drop
                        : Icons.edit_location_alt,
                  ),
                ),
              ),
              if (trail.isNotEmpty)
                Tooltip(
                  message: 'Clear trail',
                  child: IconButton(
                    onPressed: () => setState(() => trail = []),
                    icon: const Icon(Icons.clear),
                  ),
                ),
            ],
          ),
        ),
        if (movePin)
          const Padding(
            padding: EdgeInsets.only(bottom: 8),
            child: Text(
              'Tap the map to choose a new location',
              style: TextStyle(
                fontSize: 12,
                color: Color(0xFF6B7280),
              ),
            ),
          ),
        SizedBox(
          height: 340,
          child: TransitMapView(map: FlutterMap(
            mapController: map,
            options: MapOptions(
              initialCenter: location,
              initialZoom: 12.5,
              onTap: _tap,
            ),
            children: [
              TileLayer(
                urlTemplate:
                    'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                userAgentPackageName:
                    'com.example.noida_bus_tracker',
              ),
              CircleLayer(circles:[
                CircleMarker(point:location,radius:radius*1000,useRadiusInMeter:true,color:Theme.of(context).colorScheme.primary.withAlpha(12),borderColor:Theme.of(context).colorScheme.primary.withAlpha(120),borderStrokeWidth:1),
                if(gpsAccuracyMetres!=null && gpsAccuracyMetres!.isFinite && gpsAccuracyMetres!>0) CircleMarker(point:location,radius:gpsAccuracyMetres!,useRadiusInMeter:true,color:Colors.blue.withAlpha(24),borderColor:Colors.blue,borderStrokeWidth:1),
              ]),
              if (showRoutes && routeData.isNotEmpty)
                PolylineLayer(
                  polylines: [
                    for (final route in routeData)
                      if (selectedRouteId == null || selectedRouteId == route['id'])
                        for (final path in (route['paths'] as List).cast<List<LatLng>>())
                          Polyline(points: path, strokeWidth: route['id']=='R1'?6:3.5, color: RouteCatalogue.color(route)),
                  ],
                ),
              if (trail.length > 1)
                PolylineLayer(
                  polylines: [
                    Polyline(
                      points: trail,
                      strokeWidth: 5,
                    ),
                  ],
                ),
              TweenAnimationBuilder<double>(
                key: ValueKey(refreshed),
                tween: Tween(begin:MediaQuery.disableAnimationsOf(context)?1.0:0.0,end:1.0),
                duration:motionTime(context,950),curve:Curves.easeInOutCubic,
                builder:(_,value,child)=>animatedBuses(value),
              ),
              MarkerLayer(
                markers: markers,
              ),
            ],
          )),
        ),
        AnimatedSize(duration:motionTime(context),alignment:Alignment.topCenter,
          child: active==null ? const SizedBox.shrink() : ListTile(
            tileColor:Theme.of(context).colorScheme.secondaryContainer,
            leading:const Icon(Icons.directions_bus_rounded),
            title:Text(selected!,style:const TextStyle(fontWeight:FontWeight.bold)),
            subtitle:Text(active['likely_towards']?.toString().isNotEmpty==true
              ? "Estimated direction · ${active['likely_towards']}" : "Direction unavailable"),
            trailing:IconButton(tooltip:'Clear selection',onPressed:_clearBusSelection,icon:const Icon(Icons.close)),
          )),

      ],
    ),
  );
}

 Widget _header(){final t=refreshed==null?'Waiting for a location':'Updated '+refreshed!.hour.toString().padLeft(2,'0')+':'+refreshed!.minute.toString().padLeft(2,'0')+' · Adaptive refresh';return Row(children:[Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[const Text('Nearby electric buses',style:TextStyle(fontSize:20,fontWeight:FontWeight.w800)),Text(t,style:const TextStyle(fontSize:12,color:Color(0xFF6B7280)))])),IconButton(onPressed:loading?null:_load,icon:const Icon(Icons.refresh))]);}
 Widget _card(dynamic b){
  final id=b['bus_id'].toString();
  final speed=double.tryParse(b['speed'].toString());
  final dist=double.tryParse(b['distance_km'].toString());
  final dir=b['likely_towards'];
  final lastStop=(b['last_passed_stop']??b['last_stop'])?.toString();
  final nextStop=(b['likely_next_stop']??b['likely_towards'])?.toString();
  final destination=(b['likely_destination']??'').toString();
  final etaLabel=b['enrichment_status']=='pending'?'Route and ML estimates updating…':(b['eta_label']??'').toString();
  final forecast=b['forecast_3m'];
  final speedFixCount=b['speed_history'] is List?(b['speed_history'] as List).where((p)=>p is Map && p['time'] is num && (p['time'] as num)*1000>=DateTime.now().subtract(const Duration(minutes:30)).millisecondsSinceEpoch).length:0;
  final etaMin=int.tryParse(b['eta_min']?.toString()??'');
  final etaMax=int.tryParse(b['eta_max']?.toString()??'');
  final positionConfidence=(b['confidence_label']??b['position_confidence']??b['gps_confidence']??'').toString();
  final nearbyPlace=(b['nearby_place']??b['location_label']??'').toString();
  final gpsAge=parseGpsAge(b['gps_age_seconds']) ?? parseGpsAge(b['fix_age_seconds']);
  final gpsFreshness=(b['gps_freshness']??'').toString().toLowerCase();
  final stale=b['data_stale']==true||b['is_stale']==true||gpsFreshness=='stale'||gpsFreshness=='unknown'||(gpsAge!=null&&gpsAge>120);
  final route=_routeForBus(b);
  final moved=_movedLastMinutes(id);
  final status=(b['movement_status']??b['vehicle_status']??'unknown').toString().toLowerCase();
  final isMoving=!stale&&status=='moving'&&((speed??0)>=3);
  final isSelected=selected==id;

  return Card(
    elevation:isSelected?4:0,
    margin:const EdgeInsets.only(top:10),
    shape:RoundedRectangleBorder(
      borderRadius:BorderRadius.circular(20),
      side:BorderSide(
        color:isSelected?Theme.of(context).colorScheme.primary:Theme.of(context).dividerColor,
        width:isSelected?1.5:1,
      ),
    ),
    child:InkWell(
      borderRadius:BorderRadius.circular(20),
      onTap:()=>_center(b,true),
      child:Padding(
        padding:const EdgeInsets.all(15),
        child:Column(
          crossAxisAlignment:CrossAxisAlignment.start,
          children:[
            Row(
              children:[
                Container(
                  width:50,
                  height:50,
                  decoration:BoxDecoration(
                    color:Theme.of(context).colorScheme.surfaceContainerHighest,
                    borderRadius:BorderRadius.circular(15),
                  ),
                  child:CustomPaint(painter:BusCardArt(stale?'Last known':status=='stationary'?'Stationary':'Fresh GPS')),
                ),
                const SizedBox(width:12),
                Expanded(
                  child:Column(
                    crossAxisAlignment:CrossAxisAlignment.start,
                    children:[
                      Row(
                        children:[
                          Flexible(
                            child:Text(
                              id,
                              maxLines:1,
                              overflow:TextOverflow.ellipsis,
                              style:const TextStyle(fontSize:16,fontWeight:FontWeight.w800),
                            ),
                          ),
                          if(route!=null) ...[
                            const SizedBox(width:8),
                            Container(
                              padding:const EdgeInsets.symmetric(horizontal:8,vertical:4),
                              decoration:BoxDecoration(
                                color:const Color(0xFF111827),
                                borderRadius:BorderRadius.circular(7),
                              ),
                              child:Text(
                                route,
                                style:const TextStyle(
                                  color:Colors.white,
                                  fontSize:10,
                                  fontWeight:FontWeight.w800,
                                ),
                              ),
                            ),
                          ],
                        ],
                      ),
                      const SizedBox(height:4),
                      Wrap(
                        spacing:10,
                        runSpacing:3,
                        children:[
                          if(dist!=null)Text(
                            dist.toStringAsFixed(2)+' km',
                            style:const TextStyle(fontSize:12,color:Color(0xFF6B7280)),
                          ),
                          if(speed!=null)Text(
                            speed.toStringAsFixed(0)+' km/h',
                            style:const TextStyle(fontSize:12,color:Color(0xFF6B7280)),
                          ),
                          Text(
                            stale
                                ? 'Last known GPS'
                                : isMoving
                                    ? 'Live GPS'
                                    : status=='stationary'
                                        ? 'Stationary'
                                        : 'Not moving',
                            style:TextStyle(fontSize:12,color:stale?const Color(0xFFB45309):const Color(0xFF6B7280),fontWeight:FontWeight.w700),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                IconButton(
                  onPressed:()=>_fav(id),
                  tooltip: favs.contains(id) ? 'Remove favourite' : 'Add favourite',
                  icon:AnimatedSwitcher(duration:motionTime(context, 200),
                    transitionBuilder:(child, animation)=>ScaleTransition(scale:animation, child:child),
                    child:Icon(
                    favs.contains(id)?Icons.star:Icons.star_border,
                    key:ValueKey(favs.contains(id)),
                    color:favs.contains(id)?const Color(0xFFB45309):null,
                  )),
                ),
              ],
            ),
            Padding(
              padding:const EdgeInsets.only(top:10),
              child:Row(
                children:[
                  Icon(
                    isMoving?Icons.navigation_rounded:Icons.pause_circle_outline_rounded,
                    size:20,
                  ),
                  const SizedBox(width:7),
                  Expanded(
                    child:Text(
                      isMoving
                          ? 'Moving towards '+((dir is String&&dir.isNotEmpty)?dir:'destination')
                          : status=='stationary'
                              ? 'Stationary'
                              : 'Not moving',
                      style:const TextStyle(fontWeight:FontWeight.w700),
                    ),
                  ),
                ],
              ),
            ),
            if ((lastStop != null && lastStop.isNotEmpty) || (nextStop != null && nextStop.isNotEmpty) || destination.isNotEmpty || etaLabel.isNotEmpty || positionConfidence.isNotEmpty || nearbyPlace.isNotEmpty || gpsAge != null)
              Container(
                width: double.infinity,
                margin: const EdgeInsets.only(top: 10),
                padding: const EdgeInsets.all(11),
                decoration: BoxDecoration(
                  border: Border.all(color: Theme.of(context).dividerColor),
                  borderRadius: BorderRadius.circular(13),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (lastStop != null && lastStop.isNotEmpty)
                      Text('Previous route location · $lastStop', style: const TextStyle(fontSize: 12)),
                    if (nextStop != null && nextStop.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text('Upcoming route location · $nextStop', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                      ),
                    if (destination.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text('Likely destination · $destination', style: const TextStyle(fontSize: 12)),
                      ),
                    if (nearbyPlace.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text(nearbyPlace, style: const TextStyle(fontSize: 12)),
                      ),
                    if (gpsAge != null)
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text(
                          '${stale ? 'GPS delayed · last updated' : 'GPS last updated'} ${formatGpsAge(gpsAge)}',
                          style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700,
                            color: gpsAgeColor(gpsAge, Theme.of(context).brightness)),
                        ),
                      ),
                    if (positionConfidence.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text('Position confidence · $positionConfidence', style: const TextStyle(fontSize: 11, color: Color(0xFF6B7280))),
                      ),
                    if (etaMin != null && etaMax != null && etaMax >= etaMin && b['eta_status'] == 'estimated')
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text('ETA range · $etaMin–$etaMax min', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                      ),
                    if (!stale && b['forecast_3m_available']==true && forecast is Map && forecast['latitude'] is num && forecast['longitude'] is num)
                      Padding(padding: const EdgeInsets.only(top:5), child: Text('Estimated 3-min position · ${(forecast['latitude'] as num).toStringAsFixed(5)}, ${(forecast['longitude'] as num).toStringAsFixed(5)}', style: const TextStyle(fontSize:12))),
                    if (isSelected) ...[const SizedBox(height:9), SpeedHistoryChart(samples:b['speed_history'],serverTime:b['history_server_time'],currentSpeed:b['speed'],currentValid:b['speed_valid']!=false && b['vehicle_status']!='no_signal')] else Text('Speed history · $speedFixCount GPS fixes in last 30 min', style: const TextStyle(fontSize:12)),
                    if (etaLabel.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text(etaLabel, style: const TextStyle(fontSize: 12, color: Color(0xFF6B7280))),
                      ),
                  ],
                ),
              ),
            const SizedBox(height:10),
            Container(
              width:double.infinity,
              padding:const EdgeInsets.symmetric(horizontal:11,vertical:10),
              decoration:BoxDecoration(
                color:Theme.of(context).colorScheme.surfaceContainerHighest.withOpacity(.55),
                borderRadius:BorderRadius.circular(13),
              ),
              child:Row(
                children:[
                  const Icon(Icons.route_rounded,size:18,color:Color(0xFF5845AA)),
                  const SizedBox(width:8),
                  Expanded(
                    child:Text(
                      'Moved '+moved.toStringAsFixed(2)+' km in the last 5 min',
                      style:const TextStyle(fontSize:12,fontWeight:FontWeight.w700),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height:9),
            Wrap(
              spacing:6,
              runSpacing:6,
              crossAxisAlignment:WrapCrossAlignment.center,
              children:[
                _chip(followed==id&&following?'Following':'Track bus',Icons.center_focus_strong,()=>_follow(b)),
                _chip('Share',Icons.share_outlined,()=>_share(b)),
                PopupMenuButton<String>(
                  tooltip:'More bus actions',
                  onSelected:(value){
                    if(value=='eta')_eta(b);
                    if(value=='trail')_trail(b);
                    if(value=='play')_play(b);
                    if(value=='report')_report(b);
                  },
                  itemBuilder:(context)=>const [
                    PopupMenuItem(value:'eta',child:Text('ETA')),
                    PopupMenuItem(value:'trail',child:Text('View trail')),
                    PopupMenuItem(value:'play',child:Text('Playback')),
                    PopupMenuItem(value:'report',child:Text('Report issue')),
                  ],
                  child:const Padding(
                    padding:EdgeInsets.symmetric(horizontal:13,vertical:9),
                    child:Icon(Icons.more_horiz_rounded,size:20),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    ),
  );
}

 Widget _chip(String label, IconData icon, VoidCallback onTap) {
  return ActionChip(
    avatar: Icon(icon, size: 17),
    label: Text(
      label,
      style: const TextStyle(
        fontSize: 11,
        fontWeight: FontWeight.w700,
      ),
    ),
    onPressed: onTap,
    padding: const EdgeInsets.symmetric(horizontal: 4),
  );
}

 Widget _error() {
  return Card(
    color: const Color(0xFFFFF7ED),
    child: Padding(
      padding: const EdgeInsets.all(12),
      child: Row(
        children: [
          const Icon(
            Icons.warning_amber,
            color: Color(0xFFB45309),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              error ?? 'Unable to refresh bus data.',
              style: const TextStyle(
                color: Color(0xFF92400E),
                fontSize: 12,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    ),
  );
}

 Widget _empty() {
  return Card(
    child: Padding(
      padding: const EdgeInsets.all(28),
      child: Column(
        children: [
          Container(width:70,height:70,decoration:BoxDecoration(shape:BoxShape.circle,
            color:Theme.of(context).colorScheme.secondaryContainer),
            alignment:Alignment.center,child:Icon(Icons.radar_rounded,size:40,color:Theme.of(context).colorScheme.onSecondaryContainer)),
          SizedBox(height: 10),
          Text(
            refreshed==null?'Choose a search location':'No buses found nearby',
            style: TextStyle(
              fontWeight: FontWeight.w800,
            ),
          ),
          SizedBox(height: 5),
          Text(
            refreshed==null?'Use your location or search for a landmark.':'Try increasing the radius or choosing another location.',
            textAlign: TextAlign.center,
            style: TextStyle(
              color: Color(0xFF6B7280),
              fontSize: 13,
            ),
          ),
          if(refreshed!=null && radius<10) TextButton(onPressed:(){setState(()=>radius=radius<3?3:radius<5?5:10);unawaited(_load());},child:const Text('Search a wider radius')),
        ],
      ),
    ),
  );
}

}).hasMatch(reference))return const SizedBox.shrink();
  return Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
    const Text('Save your private receipt reference:'),SelectableText(reference),
    Text(data['tracking_available']==true?'Check status on the community page.':'Online tracking is currently unavailable.'),
    Wrap(spacing:8,children:[TextButton(onPressed:() async {try{await Clipboard.setData(ClipboardData(text:reference));_actionFeedback('Receipt copied.');}catch(_){_actionFeedback('Could not copy receipt. Select the reference manually.');}},child:const Text('Copy receipt')),
      if(data['tracking_available']==true) TextButton(onPressed:()=>_openWebsitePage('reports.html'),child:const Text('Track feedback'))])
  ]);
 }
 void _info(String s){if(!mounted)return;showDialog(context:context,builder:(c)=>AlertDialog(title:const Text('Noida Bus Tracker'),content:Text(s),actions:[TextButton(onPressed:()=>Navigator.pop(c),child:const Text('OK'))]));}
 void _openFavourites() {
  unawaited(_analytics('favorites_opened'));
  final favouriteBuses = buses.where(
    (b) => favs.contains(b['bus_id'].toString()),
  ).toList();

  showModalBottomSheet(
    context: context,
    showDragHandle: true,
    builder: (c) => SafeArea(
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          const Text(
            'Favourite buses',
            style: TextStyle(fontSize: 21, fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 8),
          if (favs.isEmpty)
            const Padding(
              padding: EdgeInsets.all(24),
              child: Text('No saved buses yet.'),
            ),
          for(final id in favs.where((id)=>!favouriteBuses.any((b)=>b['bus_id'].toString()==id))) ListTile(leading:const Icon(Icons.bookmark_outline),title:Text(id),subtitle:const Text('Outside current search or GPS unavailable')),
          ...favouriteBuses.map(
            (b) => ListTile(
              leading: const Icon(Icons.directions_bus_outlined),
              title: Text(b['bus_id'].toString()),
              subtitle: Text((b['distance_km'] ?? '?').toString() + ' km away'),
              onTap: () {
                Navigator.pop(c);
                _center(b, true);
              },
            ),
          ),
        ],
      ),
    ),
  );
}

 Future<void> _openWebsitePage(String page) async {
  final uri = Uri.parse('https://noidabus.netlify.app/' + page);
  try {
    final opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!opened && mounted) _info('Could not open the page. Website address: ' + uri.toString());
  } catch (_) {
    if (mounted) _info('Could not open the page. Website address: ' + uri.toString());
  }
 }

 Future<void> _shareDemandFromFix(double lat, double lon) async {
  // No extra dialog or notification: use an explicit saved preference.
  if (!mounted || !shareGpsArea || _wasBackgrounded || !lat.isFinite ||
      !lon.isFinite || lat.abs()>90 || lon.abs()>180) return;
  try {
    final visitor = analyticsVisitorId;
    if (visitor == null || visitor.isEmpty) return;
    double cell(double v) => (v / .05).round() * 5 / 100;
    final headers = await _appHeaders({'Content-Type': 'application/json'});
    if (!mounted || !shareGpsArea || _wasBackgrounded) return;
    await http.post(Uri.parse(api + '/api/analytics/location-demand'),
      headers: headers,
      body: jsonEncode({'latitude': cell(lat), 'longitude': cell(lon),
        'visitor_id': visitor, 'source': 'android', 'consent': true}),
    ).timeout(const Duration(seconds: 10));
  } catch (_) {}
 }

 Future<void> _feedback() async {
  unawaited(_analytics('feedback_opened'));
  final messageController = TextEditingController();
  String rating = '5';
  String type = 'general';
  String status = '';
  bool sending = false;

  await showDialog<void>(
    context: context,
    builder: (dialogContext) => StatefulBuilder(
      builder: (context, setDialogState) => AlertDialog(
        title: const Text('Feedback & suggestions'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              DropdownButtonFormField<String>(
                initialValue: rating,
                decoration: const InputDecoration(labelText: 'Rating'),
                items: const [
                  DropdownMenuItem(value: '5', child: Text('5 · Excellent')),
                  DropdownMenuItem(value: '4', child: Text('4 · Good')),
                  DropdownMenuItem(value: '3', child: Text('3 · Okay')),
                  DropdownMenuItem(value: '2', child: Text('2 · Poor')),
                  DropdownMenuItem(value: '1', child: Text('1 · Very poor')),
                ],
                onChanged: sending ? null : (value) { if (value != null) setDialogState(() => rating = value); },
              ),
              const SizedBox(height: 10),
              DropdownButtonFormField<String>(
                initialValue: type,
                decoration: const InputDecoration(labelText: 'Category'),
                items: const [
                  DropdownMenuItem(value: 'general', child: Text('General')),
                  DropdownMenuItem(value: 'location', child: Text('Location / map')),
                  DropdownMenuItem(value: 'bus-data', child: Text('Bus data / accuracy')),
                  DropdownMenuItem(value: 'performance', child: Text('Speed / performance')),
                  DropdownMenuItem(value: 'bug', child: Text('Bug or problem')),
                  DropdownMenuItem(value: 'other', child: Text('Other')),
                ],
                onChanged: sending ? null : (value) { if (value != null) setDialogState(() => type = value); },
              ),
              const SizedBox(height: 10),
              TextField(
                controller: messageController,
                maxLength: 1500,
                minLines: 3,
                maxLines: 6,
                decoration: const InputDecoration(
                  labelText: 'Your feedback',
                  hintText: 'What should we improve?',
                  border: OutlineInputBorder(),
                ),
              ),
              if (status.isNotEmpty) Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Text(status, style: TextStyle(color: status.startsWith('Sent') ? Colors.green : Colors.red, fontSize: 12)),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: sending ? null : () => Navigator.pop(dialogContext),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: sending ? null : () async {
              final message = messageController.text.trim();
              if (message.isEmpty) {
                setDialogState(() => status = 'Enter a suggestion before sending.');
                return;
              }
              setDialogState(() { sending = true; status = 'Sending…'; });
              try {
                final response = await http.post(
                  Uri.parse(api + '/api/feedback'),
                  headers: await _appHeaders({'Content-Type': 'application/json', 'Accept': 'application/json'}),
                  body: jsonEncode({
                    'rating': rating,
                    'feedback_type': type,
                    'message': message,
                    'time': DateTime.now().toIso8601String(),
                  }),
                ).timeout(const Duration(seconds: 12));
                final data = jsonDecode(response.body);
                if (response.statusCode < 200 || response.statusCode >= 300 || data is! Map<String, dynamic> || data['success'] != true) {
                  throw Exception(data is Map<String, dynamic> ? data['detail']?.toString() : 'Feedback submission failed');
                }
                unawaited(_analytics('feedback_submitted', {'feedback_type': type, 'rating': rating}));
                if (dialogContext.mounted) Navigator.pop(dialogContext);
                if (mounted) _actionFeedback('Feedback sent. Thank you for helping improve the tracker.');
              } catch (_) {
                if(dialogContext.mounted) setDialogState(() { sending = false; status = 'Could not send feedback. Your message is retained; try again.'; });
              }
            },
            child: Text(sending ? 'Sending…' : 'Send feedback'),
          ),
        ],
      ),
    ),
  );

  messageController.dispose();
 }

 void _settings() {
  unawaited(_analytics('settings_opened'));
  var currentDark = widget.dark;
  var palette = widget.palette;
  var alertsEnabled = nearbyAlerts;
  var hapticsEnabled=interactionHaptics;
  var areaEnabled = shareGpsArea;

  showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (sheetContext) {
      return StatefulBuilder(
        builder: (context, setSheetState) {
          return SafeArea(
            child: SingleChildScrollView(child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Padding(
                  padding: EdgeInsets.fromLTRB(20, 12, 20, 8),
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: Text(
                      'App settings',
                      style: TextStyle(
                        fontSize: 21,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                ),
                ListTile(
                  leading: Icon(
                    currentDark
                        ? Icons.dark_mode
                        : Icons.light_mode_outlined,
                  ),
                  title: const Text('Dark mode'),
                  subtitle: Text(currentDark ? 'On' : 'Off'),
                  trailing: Switch(
                    value: currentDark,
                    onChanged: (value) {
                      setSheetState(() => currentDark = value);
                      widget.toggle();
                    },
                  ),
                ),
                Padding(padding: const EdgeInsets.fromLTRB(20,8,20,12),
                  child: DropdownButtonFormField<String>(
                    initialValue: palette,
                    decoration: const InputDecoration(labelText:'Colour palette',border:OutlineInputBorder()),
                    items: [for(final item in appPalettes.entries) DropdownMenuItem(value:item.key,
                      child: Row(mainAxisSize:MainAxisSize.min,children:[
                        Icon(Icons.circle,color:item.value,size:20),const SizedBox(width:12),Text(item.key)]))],
                    onChanged:(value){if(value!=null){setSheetState(()=>palette=value);widget.choose(value);}},
                  )),
                SwitchListTile(
                  value: alertsEnabled,
                  secondary: const Icon(Icons.notifications_active_outlined),
                  title: const Text('Nearby bus alerts'),
                  subtitle: Text(
                    alertsEnabled
                        ? 'Alert when a bus comes within 1 km'
                        : 'Turn on to get nearby bus alerts',
                  ),
                  onChanged: (value) async {
                    setSheetState(() => alertsEnabled = value);
                    final prefs = await SharedPreferences.getInstance();
                    await prefs.setBool('nearby_alerts', value);
                    if (mounted) {
                      setState(() => nearbyAlerts = value);
                      if (value && buses.isNotEmpty) _checkNearbyAlert(buses);
                    }
                  },
                ),
                SwitchListTile(value:hapticsEnabled,secondary:const Icon(Icons.vibration),title:const Text('Interaction haptics'),subtitle:const Text('Optional light vibration for successful manual actions'),onChanged:(value) async {
                  final prefs=await SharedPreferences.getInstance();
                  if(!await prefs.setBool('interaction_haptics',value)||!mounted)return;
                  if(sheetContext.mounted)setSheetState(()=>hapticsEnabled=value);
                  setState(()=>interactionHaptics=value);
                  _actionFeedback('Haptic preference saved.');
                }),
                ListTile(
                  leading: const Icon(Icons.feedback_outlined),
                  title: const Text('Feedback & suggestions'),
                  subtitle: const Text('Send ideas or report app problems'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    _feedback();
                  },
                ),
                SwitchListTile(
                  secondary: const Icon(Icons.location_searching_outlined),
                  title: const Text('Share approximate GPS area'),
                  subtitle: const Text('Optional: share a broad ~5 km area for coverage analytics when using current location. No background location tracking.'),
                  value: areaEnabled,
                  onChanged: (value) async {
                    setSheetState(() => areaEnabled = value);
                    await _setGpsAreaSharing(value);
                  },
                ),
                ListTile(
                  leading: const Icon(Icons.privacy_tip_outlined),
                  title: const Text('Privacy notice'),
                  subtitle: const Text('Analytics, location and data controls'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    _openWebsitePage('privacy.html');
                  },
                ),
                ListTile(
                  leading: const Icon(Icons.gavel_outlined),
                  title: const Text('Terms of use'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    _openWebsitePage('terms.html');
                  },
                ),
                ListTile(
                  leading: const Icon(Icons.storage_outlined),
                  title: const Text('Data sources'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    _openWebsitePage('data-sources.html');
                  },
                ),
                ListTile(
                  leading: const Icon(Icons.accessibility_new_outlined),
                  title: const Text('Accessibility'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    _openWebsitePage('accessibility.html');
                  },
                ),
                ListTile(
                  leading: const Icon(Icons.cookie_outlined),
                  title: const Text('Cookies & storage'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    _openWebsitePage('cookies.html');
                  },
                ),
                const ListTile(
                  leading: Icon(Icons.insights_outlined),
                  title: Text('Usage analytics'),
                  subtitle: Text('Always on. Records app activity, device details and approximate network area. See the privacy notice for details.'),
                ),
                ListTile(
                  leading: const Icon(Icons.info_outline),
                  title: const Text('About'),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    _info(
                      'Independent project by a curious BTech student.\n'
                      'Live GPS data: MARGDARSHI · UPSRTC.',
                    );
                  },
                ),
                const SizedBox(height: 10),
              ],
            )),
          );
        },
      );
    },
  );
}

 @override
 Widget build(BuildContext context) {
  if (maintenanceMode) return _maintenancePage();
  return Scaffold(
    appBar: AppBar(
      leading: Padding(padding: const EdgeInsets.fromLTRB(14, 8, 0, 8),
        child: Image.asset('assets/brand.png', fit: BoxFit.contain, excludeFromSemantics: true)),
      titleSpacing: 12,
      title: const Text(
        'Noida Bus Tracker',
        maxLines: 1,
        softWrap: false,
        overflow: TextOverflow.visible,
        style: TextStyle(
          fontWeight: FontWeight.w800,
          fontSize: 18,
        ),
      ),
      actions: [
        PopupMenuButton<String>(
          tooltip: 'Menu',
          onSelected: (value) {
            if (value == 'routes') _openRoutes();
            if (value == 'favourites') _openFavourites();
            if (value == 'settings') _settings();
          },
          itemBuilder: (context) => const [
            PopupMenuItem(
              value: 'routes',
              child: Text('Routes & stops'),
            ),
            PopupMenuItem(
              value: 'favourites',
              child: Text('Favourite buses'),
            ),
            PopupMenuItem(
              value: 'settings',
              child: Text('Settings'),
            ),
          ],
        ),
      ],
    ),
    body: RefreshIndicator(
      onRefresh: _load,
      child: LayoutBuilder(
        builder: (context, constraints) {
          final compact = constraints.maxWidth < 900;
          final content = <Widget>[
            NearbyBoard(openFleet:_openFleet,openRoutes:_openRoutes,count:buses.length,radius:lastSearchRadius,checked:refreshed!=null),
            const SizedBox(height: 14),
            RouteReveal(milliseconds: 420, child: _searchCard()),
            const SizedBox(height: 12),
            if (compact) ...[
              RouteReveal(milliseconds: 460, child: _mapCard()),
              const SizedBox(height: 12),
              _locationCard(),
            ] else Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(flex: 3, child: RouteReveal(child: _mapCard())),
              const SizedBox(width: 12),
              Expanded(flex: 2, child: _locationCard()),
            ]),
            const SizedBox(height: 14),
            if(_playbackBus!=null) _playbackControls(),
            _header(),
            if(followed!=null && following) ListTile(leading:const Icon(Icons.gps_fixed),title:Text('Following $followed'),subtitle:const Text('Map follows available GPS updates'),trailing:TextButton(onPressed:()=>setState((){followed=null;following=false;}),child:const Text('Stop'))),
            if (error != null) _error(),
            if (loading && buses.isEmpty)
              const Padding(padding: EdgeInsets.all(20), child: Center(child: TransitLoader(label: 'Finding live electric buses…'))),
            if (loading && buses.isNotEmpty)
              const Padding(padding: EdgeInsets.symmetric(vertical: 6),child: Center(child: TransitLoader(label: 'Refreshing bus positions', compact: true))),
            if (!loading && buses.isEmpty && error == null) _empty(),
            for (final bus in buses)
              RouteReveal(key: ValueKey(bus['bus_id']), child: _card(bus)),
            const SizedBox(height: 18),
            const Text(
              'Independent project. Not a government website.\n'
              'Live GPS data sourced from MARGDARSHI · UPSRTC.',
              textAlign: TextAlign.center,
              style: TextStyle(
                color: Color(0xFF6B7280),
                fontSize: 11,
                height: 1.5,
              ),
            ),
          ];

          return ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 30),
            children: content,
          );
        },
      ),
    ),
  );
}

 Widget _locationCard() {
  return Card(
    elevation: 0,
    margin: EdgeInsets.zero,
    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
    child: Padding(
      padding: const EdgeInsets.fromLTRB(18, 18, 18, 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 42,
                height: 42,
                decoration: BoxDecoration(
                  color: const Color(0xFFE8E6FF),
                  borderRadius: BorderRadius.circular(14),
                ),
                child: const Icon(Icons.my_location_rounded, color: Color(0xFF5845AA)),
              ),
              const SizedBox(width: 12),
              const Expanded(
                child: Text(
                  'Find buses near you',
                  style: TextStyle(fontSize: 21, fontWeight: FontWeight.w800),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 11),
            decoration: BoxDecoration(
              color: Theme.of(context).colorScheme.surfaceContainerHighest,
              borderRadius: BorderRadius.circular(15),
            ),
            child: Row(
              children: [
                const Icon(Icons.place_outlined, size: 20),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    locationLabel,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          SizedBox(
            width: double.infinity,
            height: 52,
            child: FilledButton.icon(
              onPressed: locating ? null : _location,
              icon: locating
                  ? const TransitLoader(label: 'Finding your location', compact: true)
                  : const Icon(Icons.my_location_rounded),
              label: Text(locating ? 'Finding your location…' : 'Use current location'),
            ),
          ),
          CheckboxListTile(
            contentPadding: EdgeInsets.zero,
            dense: true,
            controlAffinity: ListTileControlAffinity.leading,
            value: shareGpsArea,
            title: const Text('Share broad GPS area for bus coverage (optional)', style: TextStyle(fontSize: 12)),
            subtitle: const Text('About 5 km, only when you use current location.', style: TextStyle(fontSize: 11)),
            onChanged: locating ? null : (value) => _setGpsAreaSharing(value == true),
          ),
          if (permissionBlocked)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: SizedBox(
                width: double.infinity,
                child: OutlinedButton.icon(
                  onPressed: Geolocator.openAppSettings,
                  icon: const Icon(Icons.settings_outlined),
                  label: const Text('Open app settings'),
                ),
              ),
            ),
          const SizedBox(height: 10),
          Row(
            children: [
              const Icon(Icons.radar_rounded, size: 18),
              const SizedBox(width: 7),
              const Text('Search radius', style: TextStyle(fontWeight: FontWeight.w600)),
              const Spacer(),
              DropdownButtonHideUnderline(
                child: DropdownButton<double>(
                  value: radius,
                  items: const [
                    DropdownMenuItem(value: 1, child: Text('1 km')),
                    DropdownMenuItem(value: 3, child: Text('3 km')),
                    DropdownMenuItem(value: 5, child: Text('5 km')),
                    DropdownMenuItem(value: 10, child: Text('10 km')),
                    DropdownMenuItem(value: 15, child: Text('15 km')),
                  ],
                  onChanged: (value) {
                    if (value == null) return;
                    setState(() => radius = value);
                    _load();
                  },
                ),
              ),
            ],
          ),
        ],
      ),
    ),
  );
}

 Widget _searchCard(){return Card(elevation:0,shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(20)),child:Column(children:[Padding(padding:const EdgeInsets.fromLTRB(15,5,8,5),child:Row(children:[const Icon(Icons.search_rounded),const SizedBox(width:8),Expanded(child:TextField(controller:search,onChanged:_search,decoration:const InputDecoration(hintText:'Search stops, sectors or local places…',border:InputBorder.none))),if(search.text.isNotEmpty)IconButton(onPressed:(){_cancelPlaceSearch();search.clear();setState(()=>suggestions=[]);},icon:const Icon(Icons.close))])),AnimatedSize(duration: motionTime(context, 200), alignment: Alignment.topCenter, child: Column(children: [...suggestions.map((x)=>ListTile(leading:const Icon(Icons.place_outlined),title:Text(x['name'].toString()),subtitle:(x['score'] is num && x['score']>=1)?const Text('Closest match · Local place'):x['kind']=='stop'?const Text('Mapped stop'):null,onTap:()=>_pick(x))), if(placeSearching) const ListTile(leading:SizedBox(width:18,height:18,child:CircularProgressIndicator(strokeWidth:2)),title:Text('Searching nearby places…')), if(placeSearchError!=null) ListTile(leading:const Icon(Icons.cloud_off_outlined),title:Text(placeSearchError!),trailing:TextButton(onPressed:()=>_search(search.text),child:const Text('Retry'))), if(placeSearchFinished && suggestions.isEmpty && !placeSearching) const ListTile(leading:Icon(Icons.search_off),title:Text('No matching place found'),subtitle:Text('Try a nearby stop, sector or a shorter name.')) ])) ]));}
 Widget _mapCard() {
  final markers = <Marker>[];
  Widget animatedBuses(double t) {
    final busMarkers=<Marker>[];
  for (final bus in buses) {
    final lat = double.tryParse(bus['latitude'].toString());
    final lon = double.tryParse(bus['longitude'].toString());

    if (lat == null || lon == null) continue;

    final id = bus['bus_id'].toString();
    final isSelected = id == selected;

    final end=LatLng(lat,lon);
    final old=previousFixes[id];
    final age=double.tryParse("${bus['gps_age_seconds']}")??999;
    final stale=error!=null || age>120 || bus['data_stale']==true || bus['vehicle_status']=='no_signal';
    final stationary=bus['vehicle_status']=='stationary';
    final interpolate=!stale && !stationary && old!=null && const Distance()(old,end)<1000;
    final point=interpolate ? LatLng(old.latitude+(lat-old.latitude)*t,old.longitude+(lon-old.longitude)*t) : end;
    final packet=double.tryParse("${bus['gps_heading'] ?? bus['heading']}");
    final bearing=packet!=null && packet.isFinite && packet>=0 && packet<=360 ? packet :
      interpolate && const Distance()(old,end)>5 ? const Distance().bearing(old,end) : 0.0;
    busMarkers.add(
      Marker(
        point: point,
        width: 108, height: 108, rotate: true,
        child: GestureDetector(
          onTap: () => _center(bus, true),
          child: CoachView(selected: isSelected,
            bearing: bearing,
            status: stale ? 'Last known' : stationary ? 'Stationary' : 'Fresh GPS'),
        ),
      ),
    );
  }

    return MarkerLayer(markers:busMarkers);
  }
  final active = selected==null?null:_find(selected!);
  markers.add(
    Marker(
      point: location,
      width: 40,
      height: 40,
      child: Container(
        decoration: BoxDecoration(
          color: const Color(0xFF2563EB),
          shape: BoxShape.circle,
          border: Border.all(
            color: Colors.white,
            width: 4,
          ),
        ),
        child: const Icon(
          Icons.my_location_rounded,
          color: Colors.white,
          size: 18,
        ),
      ),
    ),
  );

  if (stops) {
    for (final stop in mappedStops.entries) {
      markers.add(
        Marker(
          point: stop.value,
          width: 32,
          height: 32,
          child: Tooltip(
            message: stop.key,
            child: const Icon(
              Icons.location_on,
              color: Color(0xFFB45309),
              size: 27,
            ),
          ),
        ),
      );
    }
  }

  return Card(
    elevation: 0,
    shape: RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(24),
    ),
    clipBehavior: Clip.antiAlias,
    child: Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 6, 7),
          child: Row(
            children: [
              const Expanded(
                child: Text(
                  'LIVE MAP',
                  style: TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              Tooltip(
                message: showRoutes ? 'Hide routes' : 'Show routes',
                child: IconButton(
                  onPressed: () {
                    if (routeData.isEmpty) unawaited(_loadRoutes());
                    setState(() { showRoutes = !showRoutes; selectedRouteId = null; });
                  },
                  icon: AnimatedSwitcher(duration: motionTime(context), child: Icon(showRoutes ? Icons.alt_route : Icons.route_outlined, key: ValueKey(showRoutes))),
                ),
              ),
              Tooltip(
                message: stops ? 'Hide stops' : 'Show stops',
                child: IconButton(
                  onPressed: () => setState(() => stops = !stops),
                  icon: Icon(
                    stops
                        ? Icons.visibility
                        : Icons.location_on_outlined,
                  ),
                ),
              ),
              Tooltip(
                message: 'Use my location',
                child: IconButton(
                  onPressed: _location,
                  icon: const Icon(Icons.my_location),
                ),
              ),
              Tooltip(
                message: movePin ? 'Finish choosing location' : 'Move location pin',
                child: IconButton(
                  onPressed: () => setState(() => movePin = !movePin),
                  icon: Icon(
                    movePin
                        ? Icons.pin_drop
                        : Icons.edit_location_alt,
                  ),
                ),
              ),
              if (trail.isNotEmpty)
                Tooltip(
                  message: 'Clear trail',
                  child: IconButton(
                    onPressed: () => setState(() => trail = []),
                    icon: const Icon(Icons.clear),
                  ),
                ),
            ],
          ),
        ),
        if (movePin)
          const Padding(
            padding: EdgeInsets.only(bottom: 8),
            child: Text(
              'Tap the map to choose a new location',
              style: TextStyle(
                fontSize: 12,
                color: Color(0xFF6B7280),
              ),
            ),
          ),
        SizedBox(
          height: 340,
          child: TransitMapView(map: FlutterMap(
            mapController: map,
            options: MapOptions(
              initialCenter: location,
              initialZoom: 12.5,
              onTap: _tap,
            ),
            children: [
              TileLayer(
                urlTemplate:
                    'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                userAgentPackageName:
                    'com.example.noida_bus_tracker',
              ),
              if (showRoutes && routeData.isNotEmpty)
                PolylineLayer(
                  polylines: [
                    for (final route in routeData)
                      if (selectedRouteId == null || selectedRouteId == route['id'])
                        for (final path in (route['paths'] as List).cast<List<LatLng>>())
                          Polyline(points: path, strokeWidth: route['id']=='R1'?6:3.5, color: RouteCatalogue.color(route)),
                  ],
                ),
              if (trail.length > 1)
                PolylineLayer(
                  polylines: [
                    Polyline(
                      points: trail,
                      strokeWidth: 5,
                    ),
                  ],
                ),
              TweenAnimationBuilder<double>(
                key: ValueKey(refreshed),
                tween: Tween(begin:MediaQuery.disableAnimationsOf(context)?1.0:0.0,end:1.0),
                duration:motionTime(context,950),curve:Curves.easeInOutCubic,
                builder:(_,value,child)=>animatedBuses(value),
              ),
              MarkerLayer(
                markers: markers,
              ),
            ],
          )),
        ),
        AnimatedSize(duration:motionTime(context),alignment:Alignment.topCenter,
          child: active==null ? const SizedBox.shrink() : ListTile(
            tileColor:Theme.of(context).colorScheme.secondaryContainer,
            leading:const Icon(Icons.directions_bus_rounded),
            title:Text(selected!,style:const TextStyle(fontWeight:FontWeight.bold)),
            subtitle:Text(active['likely_towards']?.toString().isNotEmpty==true
              ? "Estimated direction · ${active['likely_towards']}" : "Direction unavailable"),
            trailing:IconButton(tooltip:'Clear selection',onPressed:_clearBusSelection,icon:const Icon(Icons.close)),
          )),

      ],
    ),
  );
}

 Widget _header(){final t=refreshed==null?'Waiting for a location':'Updated '+refreshed!.hour.toString().padLeft(2,'0')+':'+refreshed!.minute.toString().padLeft(2,'0')+' · Adaptive refresh';return Row(children:[Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[const Text('Nearby electric buses',style:TextStyle(fontSize:20,fontWeight:FontWeight.w800)),Text(t,style:const TextStyle(fontSize:12,color:Color(0xFF6B7280)))])),IconButton(onPressed:loading?null:_load,icon:const Icon(Icons.refresh))]);}
 Widget _card(dynamic b){
  final id=b['bus_id'].toString();
  final speed=double.tryParse(b['speed'].toString());
  final dist=double.tryParse(b['distance_km'].toString());
  final dir=b['likely_towards'];
  final lastStop=(b['last_passed_stop']??b['last_stop'])?.toString();
  final nextStop=(b['likely_next_stop']??b['likely_towards'])?.toString();
  final destination=(b['likely_destination']??'').toString();
  final etaLabel=b['enrichment_status']=='pending'?'Route and ML estimates updating…':(b['eta_label']??'').toString();
  final forecast=b['forecast_3m'];
  final speedFixCount=b['speed_history'] is List?(b['speed_history'] as List).where((p)=>p is Map && p['time'] is num && (p['time'] as num)*1000>=DateTime.now().subtract(const Duration(minutes:30)).millisecondsSinceEpoch).length:0;
  final etaMin=int.tryParse(b['eta_min']?.toString()??'');
  final etaMax=int.tryParse(b['eta_max']?.toString()??'');
  final positionConfidence=(b['confidence_label']??b['position_confidence']??b['gps_confidence']??'').toString();
  final nearbyPlace=(b['nearby_place']??b['location_label']??'').toString();
  final gpsAge=parseGpsAge(b['gps_age_seconds']) ?? parseGpsAge(b['fix_age_seconds']);
  final gpsFreshness=(b['gps_freshness']??'').toString().toLowerCase();
  final stale=b['data_stale']==true||b['is_stale']==true||gpsFreshness=='stale'||gpsFreshness=='unknown'||(gpsAge!=null&&gpsAge>120);
  final route=_routeForBus(b);
  final moved=_movedLastMinutes(id);
  final status=(b['movement_status']??b['vehicle_status']??'unknown').toString().toLowerCase();
  final isMoving=!stale&&status=='moving'&&((speed??0)>=3);
  final isSelected=selected==id;

  return Card(
    elevation:isSelected?4:0,
    margin:const EdgeInsets.only(top:10),
    shape:RoundedRectangleBorder(
      borderRadius:BorderRadius.circular(20),
      side:BorderSide(
        color:isSelected?Theme.of(context).colorScheme.primary:Theme.of(context).dividerColor,
        width:isSelected?1.5:1,
      ),
    ),
    child:InkWell(
      borderRadius:BorderRadius.circular(20),
      onTap:()=>_center(b,true),
      child:Padding(
        padding:const EdgeInsets.all(15),
        child:Column(
          crossAxisAlignment:CrossAxisAlignment.start,
          children:[
            Row(
              children:[
                Container(
                  width:50,
                  height:50,
                  decoration:BoxDecoration(
                    color:Theme.of(context).colorScheme.surfaceContainerHighest,
                    borderRadius:BorderRadius.circular(15),
                  ),
                  child:CustomPaint(painter:BusCardArt(stale?'Last known':status=='stationary'?'Stationary':'Fresh GPS')),
                ),
                const SizedBox(width:12),
                Expanded(
                  child:Column(
                    crossAxisAlignment:CrossAxisAlignment.start,
                    children:[
                      Row(
                        children:[
                          Flexible(
                            child:Text(
                              id,
                              maxLines:1,
                              overflow:TextOverflow.ellipsis,
                              style:const TextStyle(fontSize:16,fontWeight:FontWeight.w800),
                            ),
                          ),
                          if(route!=null) ...[
                            const SizedBox(width:8),
                            Container(
                              padding:const EdgeInsets.symmetric(horizontal:8,vertical:4),
                              decoration:BoxDecoration(
                                color:const Color(0xFF111827),
                                borderRadius:BorderRadius.circular(7),
                              ),
                              child:Text(
                                route,
                                style:const TextStyle(
                                  color:Colors.white,
                                  fontSize:10,
                                  fontWeight:FontWeight.w800,
                                ),
                              ),
                            ),
                          ],
                        ],
                      ),
                      const SizedBox(height:4),
                      Wrap(
                        spacing:10,
                        runSpacing:3,
                        children:[
                          if(dist!=null)Text(
                            dist.toStringAsFixed(2)+' km',
                            style:const TextStyle(fontSize:12,color:Color(0xFF6B7280)),
                          ),
                          if(speed!=null)Text(
                            speed.toStringAsFixed(0)+' km/h',
                            style:const TextStyle(fontSize:12,color:Color(0xFF6B7280)),
                          ),
                          Text(
                            stale
                                ? 'Last known GPS'
                                : isMoving
                                    ? 'Live GPS'
                                    : status=='stationary'
                                        ? 'Stationary'
                                        : 'Not moving',
                            style:TextStyle(fontSize:12,color:stale?const Color(0xFFB45309):const Color(0xFF6B7280),fontWeight:FontWeight.w700),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                IconButton(
                  onPressed:()=>_fav(id),
                  tooltip: favs.contains(id) ? 'Remove favourite' : 'Add favourite',
                  icon:AnimatedSwitcher(duration:motionTime(context, 200),
                    transitionBuilder:(child, animation)=>ScaleTransition(scale:animation, child:child),
                    child:Icon(
                    favs.contains(id)?Icons.star:Icons.star_border,
                    key:ValueKey(favs.contains(id)),
                    color:favs.contains(id)?const Color(0xFFB45309):null,
                  )),
                ),
              ],
            ),
            Padding(
              padding:const EdgeInsets.only(top:10),
              child:Row(
                children:[
                  Icon(
                    isMoving?Icons.navigation_rounded:Icons.pause_circle_outline_rounded,
                    size:20,
                  ),
                  const SizedBox(width:7),
                  Expanded(
                    child:Text(
                      isMoving
                          ? 'Moving towards '+((dir is String&&dir.isNotEmpty)?dir:'destination')
                          : status=='stationary'
                              ? 'Stationary'
                              : 'Not moving',
                      style:const TextStyle(fontWeight:FontWeight.w700),
                    ),
                  ),
                ],
              ),
            ),
            if ((lastStop != null && lastStop.isNotEmpty) || (nextStop != null && nextStop.isNotEmpty) || destination.isNotEmpty || etaLabel.isNotEmpty || positionConfidence.isNotEmpty || nearbyPlace.isNotEmpty || gpsAge != null)
              Container(
                width: double.infinity,
                margin: const EdgeInsets.only(top: 10),
                padding: const EdgeInsets.all(11),
                decoration: BoxDecoration(
                  border: Border.all(color: Theme.of(context).dividerColor),
                  borderRadius: BorderRadius.circular(13),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (lastStop != null && lastStop.isNotEmpty)
                      Text('Previous route location · $lastStop', style: const TextStyle(fontSize: 12)),
                    if (nextStop != null && nextStop.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text('Upcoming route location · $nextStop', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                      ),
                    if (destination.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text('Likely destination · $destination', style: const TextStyle(fontSize: 12)),
                      ),
                    if (nearbyPlace.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text(nearbyPlace, style: const TextStyle(fontSize: 12)),
                      ),
                    if (gpsAge != null)
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text(
                          '${stale ? 'GPS delayed · last updated' : 'GPS last updated'} ${formatGpsAge(gpsAge)}',
                          style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700,
                            color: gpsAgeColor(gpsAge, Theme.of(context).brightness)),
                        ),
                      ),
                    if (positionConfidence.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text('Position confidence · $positionConfidence', style: const TextStyle(fontSize: 11, color: Color(0xFF6B7280))),
                      ),
                    if (etaMin != null && etaMax != null && etaMax >= etaMin && b['eta_status'] == 'estimated')
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text('ETA range · $etaMin–$etaMax min', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                      ),
                    if (!stale && b['forecast_3m_available']==true && forecast is Map && forecast['latitude'] is num && forecast['longitude'] is num)
                      Padding(padding: const EdgeInsets.only(top:5), child: Text('Estimated 3-min position · ${(forecast['latitude'] as num).toStringAsFixed(5)}, ${(forecast['longitude'] as num).toStringAsFixed(5)}', style: const TextStyle(fontSize:12))),
                    if (isSelected) ...[const SizedBox(height:9), SpeedHistoryChart(samples:b['speed_history'],serverTime:b['history_server_time'],currentSpeed:b['speed'],currentValid:b['speed_valid']!=false && b['vehicle_status']!='no_signal')] else Text('Speed history · $speedFixCount GPS fixes in last 30 min', style: const TextStyle(fontSize:12)),
                    if (etaLabel.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text(etaLabel, style: const TextStyle(fontSize: 12, color: Color(0xFF6B7280))),
                      ),
                  ],
                ),
              ),
            const SizedBox(height:10),
            Container(
              width:double.infinity,
              padding:const EdgeInsets.symmetric(horizontal:11,vertical:10),
              decoration:BoxDecoration(
                color:Theme.of(context).colorScheme.surfaceContainerHighest.withOpacity(.55),
                borderRadius:BorderRadius.circular(13),
              ),
              child:Row(
                children:[
                  const Icon(Icons.route_rounded,size:18,color:Color(0xFF5845AA)),
                  const SizedBox(width:8),
                  Expanded(
                    child:Text(
                      'Moved '+moved.toStringAsFixed(2)+' km in the last 5 min',
                      style:const TextStyle(fontSize:12,fontWeight:FontWeight.w700),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height:9),
            Wrap(
              spacing:6,
              runSpacing:6,
              crossAxisAlignment:WrapCrossAlignment.center,
              children:[
                _chip(followed==id&&following?'Following':'Track bus',Icons.center_focus_strong,()=>_follow(b)),
                _chip('Share',Icons.share_outlined,()=>_share(b)),
                PopupMenuButton<String>(
                  tooltip:'More bus actions',
                  onSelected:(value){
                    if(value=='eta')_eta(b);
                    if(value=='trail')_trail(b);
                    if(value=='play')_play(b);
                    if(value=='report')_report(b);
                  },
                  itemBuilder:(context)=>const [
                    PopupMenuItem(value:'eta',child:Text('ETA')),
                    PopupMenuItem(value:'trail',child:Text('View trail')),
                    PopupMenuItem(value:'play',child:Text('Playback')),
                    PopupMenuItem(value:'report',child:Text('Report issue')),
                  ],
                  child:const Padding(
                    padding:EdgeInsets.symmetric(horizontal:13,vertical:9),
                    child:Icon(Icons.more_horiz_rounded,size:20),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    ),
  );
}

 Widget _chip(String label, IconData icon, VoidCallback onTap) {
  return ActionChip(
    avatar: Icon(icon, size: 17),
    label: Text(
      label,
      style: const TextStyle(
        fontSize: 11,
        fontWeight: FontWeight.w700,
      ),
    ),
    onPressed: onTap,
    padding: const EdgeInsets.symmetric(horizontal: 4),
  );
}

 Widget _error() {
  return Card(
    color: const Color(0xFFFFF7ED),
    child: Padding(
      padding: const EdgeInsets.all(12),
      child: Row(
        children: [
          const Icon(
            Icons.warning_amber,
            color: Color(0xFFB45309),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              error ?? 'Unable to refresh bus data.',
              style: const TextStyle(
                color: Color(0xFF92400E),
                fontSize: 12,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    ),
  );
}

 Widget _empty() {
  return Card(
    child: Padding(
      padding: const EdgeInsets.all(28),
      child: Column(
        children: [
          Container(width:70,height:70,decoration:BoxDecoration(shape:BoxShape.circle,
            color:Theme.of(context).colorScheme.secondaryContainer),
            alignment:Alignment.center,child:Icon(Icons.radar_rounded,size:40,color:Theme.of(context).colorScheme.onSecondaryContainer)),
          SizedBox(height: 10),
          Text(
            refreshed==null?'Choose a search location':'No buses found nearby',
            style: TextStyle(
              fontWeight: FontWeight.w800,
            ),
          ),
          SizedBox(height: 5),
          Text(
            refreshed==null?'Use your location or search for a landmark.':'Try increasing the radius or choosing another location.',
            textAlign: TextAlign.center,
            style: TextStyle(
              color: Color(0xFF6B7280),
              fontSize: 13,
            ),
          ),
          if(refreshed!=null && radius<10) TextButton(onPressed:(){setState(()=>radius=radius<3?3:radius<5?5:10);unawaited(_load());},child:const Text('Search a wider radius')),
        ],
      ),
    ),
  );
}

}