import 'press_feedback.dart';
import 'notification_reminder.dart';
import 'service_design.dart';
import 'departure_intro.dart';
import 'nearby_card.dart';
import 'mobile_config.dart';
import 'verified.dart' show vehicleType;
import 'commute.dart';
import 'journey.dart';
import 'package:flutter/foundation.dart' show compute,kIsWeb;
import 'package:flutter_localizations/flutter_localizations.dart';
import 'usage_gate.dart';
import 'route_catalogue.dart';
import 'app_experience.dart';
import 'feedback_rating.dart';
import 'nearby_visuals.dart';
import 'transit_loader.dart';
import 'mode_wipe.dart';
import 'fleet_entry.dart';
import 'speed_history_chart.dart';
import 'update_gate.dart';
import 'update_reminders.dart';
import 'coach_view.dart';
import 'dart:async';
import 'transit_ui.dart';
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'secure_http.dart' as http;
import 'package:latlong2/latlong.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:device_info_plus/device_info_plus.dart';
import 'package:url_launcher/url_launcher.dart';

class _TrackingFailure implements Exception {
  final String message;
  const _TrackingFailure(this.message);
}

bool recordedFailure=false;
Future<void> rememberFailure(Object failure) async {
  if(recordedFailure)return;
  recordedFailure=true;
  try{
    final name=failure.runtimeType.toString().replaceAll(RegExp('[^a-zA-Z0-9_]'),'');
    final version=(await PackageInfo.fromPlatform()).version;
    await (await SharedPreferences.getInstance()).setString('localFailure','Android $version · $name');
  }catch(_){}
}

int? startupMs;
Future<void> main() async {
  final startup=Stopwatch()..start();
  WidgetsFlutterBinding.ensureInitialized();
  // Keep one diagnostic locally. Never record raw errors, stack traces or location.
  final previous=FlutterError.onError;
  FlutterError.onError=(details){
    previous?.call(details);
    if(details.exception is! NetworkImageLoadException){
      unawaited(rememberFailure(details.exception));
    }
  };
  final dispatcher=WidgetsBinding.instance.platformDispatcher;
  final original=dispatcher.onError;
  dispatcher.onError=(error,stack){
    unawaited(rememberFailure(error));
    return original?.call(error,stack)??false;
  };
  await MobileConfig.restore();
  WidgetsBinding.instance.addPostFrameCallback((_){startupMs=startup.elapsedMilliseconds;});
  runApp(const App());
  unawaited(MobileConfig.refresh());
  scheduleConfig();
}

void scheduleConfig(){
 Timer(cfg.interval(cfg.revision==0?'status':'config'),()async{await MobileConfig.refresh();scheduleConfig();});
}

class App extends StatefulWidget { const App({super.key}); @override State<App> createState()=>_AppState(); }
class _AppState extends State<App> with WidgetsBindingObserver {
  String palette='Mint Transit';
  bool dark=false, hindi=false, amoled=false;

  AppExperience experience=AppExperience.empty;
  SeasonalEvent? event;
  bool frost=true, _experienceBusy=false;
  Timer? _experienceTimer;
  DateTime? _lastExperienceFetch;
  Future<void> _refreshExperience({bool force=false}) async {
    if(_experienceBusy)return;
    final now=DateTime.now();
    final next=experience.active(now);
    if(mounted&&next!=event)setState(()=>event=next);
    if(!force&&_lastExperienceFetch!=null&&now.difference(_lastExperienceFetch!)<cfg.interval('experience'))return;
    _experienceBusy=true;_lastExperienceFetch=now;
    try{final value=await fetchExperience();if(mounted)setState((){experience=value;event=value.active(DateTime.now());});}catch(_){}finally{_experienceBusy=false;}
  }
  Future<void> _toggleFrost() async {
    final next=!frost;
    await (await SharedPreferences.getInstance()).setBool(frostPreference,next);
    if(mounted)setState(()=>frost=next);
  }
  @override void didChangeAppLifecycleState(AppLifecycleState state){
    if(state==AppLifecycleState.resumed){unawaited(MobileConfig.refresh());unawaited(_refreshExperience(force:true));_experienceTimer??=Timer.periodic(cfg.interval('status'),(_)=>_refreshExperience());}
    else if(state==AppLifecycleState.paused||state==AppLifecycleState.hidden){_experienceTimer?.cancel();_experienceTimer=null;}
  }
  @override void dispose(){WidgetsBinding.instance.removeObserver(this);_experienceTimer?.cancel();super.dispose();}
  @override
  void initState(){super.initState();WidgetsBinding.instance.addObserver(this);_restore();_experienceTimer=Timer.periodic(cfg.interval('status'),(_)=>_refreshExperience());}
  Future<void> _restore() async {
    try{
      final prefs=await SharedPreferences.getInstance();
      tapVibration=prefs.getBool('interaction_haptics')??true;
      final saved=prefs.getString('app_palette');
      AppExperience initial=AppExperience.empty;
      try{initial=AppExperience.parse(await rootBundle.loadString('assets/app-experience.json'));}catch(_){}
      try{final cached=prefs.getString(experienceCache);if(cached!=null)initial=AppExperience.parse(cached);}catch(_){}
      if(mounted)setState((){
        if(appPalettes.containsKey(saved))palette=saved!;
        dark=prefs.getBool('theme_dark')??false; hindi=prefs.getBool('hindi')??false; amoled=prefs.getBool('amoled')??false;
        frost=prefs.getBool(frostPreference)??true;
        experience=initial;event=initial.active(DateTime.now());
      });
    }catch(_){}finally{if(mounted){unawaited(_refreshExperience(force:true));}}
  }
  Future<void> _language() async{
    setState(()=>hindi=!hindi);
    await (await SharedPreferences.getInstance()).setBool('hindi',hindi);
  }
  Future<void> _choose(String value) async {
    if(!await (await SharedPreferences.getInstance()).setString('app_palette',value))throw StateError('Save failed');
    if(mounted)setState(()=>palette=value);
  }
  Future<void> _toggle() async {
    final value=!dark;
    if(!await (await SharedPreferences.getInstance()).setBool('theme_dark',value))throw StateError('Save failed');
    if(mounted)setState(()=>dark=value);
  }
  @override
  Widget build(BuildContext context)=>MaterialApp(builder:(_,child)=>PressFeedback(child:child!),debugShowCheckedModeBanner:false,title:'Noida Bus Tracker',
    locale:Locale(hindi?'hi':'en'),supportedLocales:const [Locale('en'),Locale('hi')],
    localizationsDelegates:GlobalMaterialLocalizations.delegates,
    themeMode:dark?ThemeMode.dark:ThemeMode.light,theme:transitTheme(Brightness.light,palette,seasonalColor:frost?event?.color:null),
    darkTheme:transitTheme(Brightness.dark,palette,amoled:amoled,seasonalColor:frost?event?.color:null),home:DepartureIntro(child:AndroidUpdateGate(child:UsageGate(language:_language,child:Home(
      language:_language,
      amoled:amoled,black:()async{setState((){amoled=!amoled;dark=true;});final p=await SharedPreferences.getInstance();await p.setBool('amoled',amoled);await p.setBool('theme_dark',true);},
      dark:dark,toggle:_toggle,palette:palette,choose:_choose,event:event,frost:frost,toggleFrost:_toggleFrost,slots:experience.slots)))));
}

class Home extends StatefulWidget {
  final bool dark,amoled;
  final VoidCallback language,black;
  final Future<void> Function() toggle;
  final String palette;
  final Future<void> Function(String) choose;
  final SeasonalEvent? event;
  final bool frost;
  final Future<void> Function()? toggleFrost;
  final List<ExperienceSlot> slots;
  const Home({super.key,required this.language,required this.amoled,required this.black,required this.dark,required this.toggle,required this.palette,required this.choose,this.event,this.frost=true,this.toggleFrost,this.slots=const []});
  @override State<Home> createState()=>_HomeState();
}

class _HomeState extends State<Home> with WidgetsBindingObserver {

 final alerts=NotificationReminder();
 Future<void> _checkAlerts()async{
  if(kIsWeb||!Platform.isAndroid||!mounted||maintenanceMode)return;
  await alerts.check(context,context.hindi,(value){
    if(mounted)unawaited(_sendAnalytics('notification_permission',{'permission_status':value}));
  });
 }
 String? analyticsVisitorId;
 bool _analyticsInitialized=false;
 Timer? _heartbeatTimer, _openRetry;
 bool _openBusy = false;
 int _retryIndex = 0;
 static const _openRetrySeconds = [5, 20, 60];
 bool _heartbeatBusy=false;
 String _uuid(){final random=math.Random.secure();final b=List<int>.generate(16,(_)=>random.nextInt(256));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;final h=b.map((v)=>v.toRadixString(16).padLeft(2,'0')).join();return '${h.substring(0,8)}-${h.substring(8,12)}-${h.substring(12,16)}-${h.substring(16,20)}-${h.substring(20)}';}
 Future<void> _heartbeat() async {
   if(!mounted||_wasBackgrounded||_heartbeatBusy)return;
   if(!_analyticsInitialized){await _initAnalytics();return;}
   _heartbeatBusy=true;try{await _sendAnalytics('app_heartbeat');}finally{_heartbeatBusy=false;}
 }
 Future<void> _feedbackHistory() async {
   final prefs=await SharedPreferences.getInstance();
   final refs=(prefs.getStringList('feedback_receipts_v1')??[]).where((v)=>RegExp(r'^[a-f0-9]{32}$').hasMatch(v)).take(20).toList();
   if(!mounted)return;
   await showModalBottomSheet<void>(context:context,showDragHandle:true,isScrollControlled:true,builder:(c)=>SafeArea(child:SizedBox(height:MediaQuery.of(c).size.height*.55,child:Column(children:[
     Text('My feedback',style:Theme.of(c).textTheme.titleLarge),const SizedBox(height:8),
     if(refs.isEmpty)const Padding(padding:EdgeInsets.all(16),child:Text('Your submitted feedback references will appear here.')),
     Expanded(child:ListView(children:[for(final ref in refs)ListTile(leading:const Icon(Icons.receipt_long),title:Text('Reference ${ref.substring(0,8)}…'),subtitle:const Text('View latest status'),onTap:()=>launchUrl(cfg.link('community.html').replace(fragment:ref),mode:LaunchMode.externalApplication),trailing:IconButton(tooltip:'Copy reference',onPressed:()=>Clipboard.setData(ClipboardData(text:ref)),icon:const Icon(Icons.copy)))])),
     TextButton(onPressed:()=>Navigator.pop(c),child:Text(context.tr('Done','हो गया')))
   ]))));
 }
 Future<void> _prepareAnalyticsIdentity() async {
   final prefs=await SharedPreferences.getInstance();
   analyticsVisitorId=prefs.getString('analytics_visitor_id');
   if(analyticsVisitorId==null||analyticsVisitorId!.isEmpty){
     analyticsVisitorId=_uuid();
     await prefs.setString('analytics_visitor_id',analyticsVisitorId!);
   }
 }
 bool shareGpsArea = false;
 bool interactionHaptics=false, alertSound=false, alertVibration=true;
 String routeSource='Loading route catalogue…';
 Future<void> _tactile({bool error=false}) async {
   if(!interactionHaptics||!mounted||MediaQuery.of(context).disableAnimations)return;
   await pulseTap(error:error);
 }
 bool saver=false;
 String? localFailure;
 Set<String> savedStops={};
 final Map<String,Bus> savedFixes={};
 DateTime? lastCacheWrite;
 Future<void> _cacheFavourites({bool force=false})async{
   if(!force&&(favs.isEmpty||DateTime.now().difference(lastCacheWrite??DateTime(2000)).inSeconds<60))return;
   lastCacheWrite=DateTime.now();
   savedFixes.removeWhere((id,b)=>!favs.contains(id)||(gpsAge(b)??3600)>=3600);
   for(final b in buses){
     final id=b['bus_id'].toString();
     if(favs.contains(id)&&live(b)&&coords(b)!=null){
       savedFixes[id]={for(final k in ['bus_id','latitude','longitude','gps_fix_time','likely_next_stop'])k:b[k],'is_stale':true,'data_stale':true};
     }
   }
   try{await(await SharedPreferences.getInstance()).setString('favouriteFixes',jsonEncode(savedFixes));}catch(_){}
 }
 Bus? _savedBus(String id){
   final current=_find(id);
   if(current!=null)return Bus.from(current);
   final last=savedFixes[id];
   return last!=null&&(gpsAge(last)??3600)<3600?last:null;
 }

 Future<void> _saveStop(String name)async{
   final next={...savedStops};
   final remove=next.remove(name);
   if(!remove)next.add(name);
   try{
     final ok=await (await SharedPreferences.getInstance()).setStringList('savedStops',next.toList());
     if(!mounted)return;
     if(!ok)throw StateError('save');
     setState(()=>savedStops=next);
     _toast(remove?context.tr('Stop removed','स्टॉप हटाया'):context.tr('Stop saved','स्टॉप सेव किया'));
   }catch(_){if(mounted)_toast(context.tr('Could not save changes','बदलाव सेव नहीं हुए'));}
 }
 Future<void> _chooseSavedStop()async{
   if(mappedStops.isEmpty){await _showRouteLoad(context.tr('Loading stops…','स्टॉप लोड हो रहे हैं…'));}
   if(!mounted)return;
   final name=await showSearch<String?>(context:context,delegate:StopPicker(
     mappedStops.keys.toList()..sort(),context.tr('Save a stop','स्टॉप सेव करें'),context.hindi));
   if(!mounted||name==null)return;
   if(savedStops.contains(name)){_toast(context.tr('Already saved','पहले से सेव है'));return;}
   await _saveStop(name);
 }

 static const _gpsAreaPreference = 'consented_broad_gps_area_v2';
 Future<void> _setGpsAreaSharing(bool enabled) async {
   if (!mounted) return;
   setState(() => shareGpsArea = enabled);
   await (await SharedPreferences.getInstance()).setBool(_gpsAreaPreference, enabled);
   if(enabled)await _prepareAnalyticsIdentity();
 }
 late String analyticsSessionId;
 String analyticsAppVersion='';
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
 final mapKey=GlobalKey();
 void _moveMap(LatLng point,double zoom){
   if(mounted&&mapKey.currentContext!=null)map.move(point,zoom);
 }
 final map=MapController(); final search=TextEditingController(); Timer? refreshTimer,searchTimer,maintenanceTimer; bool maintenanceMode=false,maintenanceCheckRunning=false; String maintenanceMessage='We are making a few improvements. Please check back shortly.'; int? maintenanceExpiresAt;
 LatLng location=const LatLng(28.4598,77.5184); List<dynamic> buses=[]; List<dynamic> suggestions=[]; List<Map<String, dynamic>> routeData = [];
 Map<String, LatLng> mappedStops = {};
 Future<void>? _routesRequest;
 String? selectedRouteId; Set<String> favs={}; Map<String,List<LatLng>> history={}; Map<String,List<DateTime>> historyTimes={}; List<LatLng> trail=[];
 double lastSearchRadius=5;
 LatLng? _lastSuccessfulLocation;
 Map<String,LatLng> previousFixes={};
 double radius=5; bool loading=false,locating=false,movePin=false,stops=false,showRoutes=false,permissionBlocked=false; String? error,selected; String locationLabel='Use your current location'; DateTime? refreshed;
 final searchPlaces=const [['Botanical Garden',28.5641,77.3358],['Sector 37',28.5626,77.3402],['Noida City Center',28.5745,77.3560],['Sector 52',28.5850,77.3640],['Sector 62',28.6280,77.3770],['Pari Chowk',28.4652,77.5080],['Chaar Murti',28.603653,77.425343],['Ek Murti',28.6000,77.4475],['Gaur Chowk',28.6150,77.4350],['Gaur City',28.6155,77.4240],['Surajpur',28.5185,77.4990],['Kasna Village',28.4300,77.5150],['Sector 90',28.5350,77.3890],['Noida International Airport',28.17556,77.60500]];

 bool _manifestPaused=false;
 @override void initState(){
  super.initState();
  WidgetsBinding.instance.addObserver(this);
  config.addListener(_configured);
  if(!kIsWeb&&Platform.isAndroid){
    _alertsChannel.setMethodCallHandler((call) async {
      if(call.method == 'destinationReady') await _consumeFare();
    });
    WidgetsBinding.instance.addPostFrameCallback((_)=>_consumeFare());
    connection=const EventChannel('noidabus/network').receiveBroadcastStream().distinct()
      .listen(_connectionChanged,onError:(Object _) {});
  }
  analyticsSessionId=DateTime.now().microsecondsSinceEpoch.toString()+'-'+hashCode.toString();
  _initApp();_loadRoutes();_checkForUpdate();
  WidgetsBinding.instance.addPostFrameCallback((_)=>_checkAlerts());
  _startTimers();
  _pollMaintenanceStatus();
  _visibilityTimer=Timer.periodic(const Duration(seconds:1),(_)=>_pruneExpiredBuses());
 }
 void _startTimers(){
  _heartbeatTimer?.cancel();maintenanceTimer?.cancel();
  _heartbeatTimer=Timer.periodic(cfg.interval('heartbeat'),(_)=>_heartbeat());
  maintenanceTimer=Timer.periodic(cfg.interval(maintenanceMode?'urgent':'maintenance'),(_)=>_pollMaintenanceStatus());
 }
 void _configured(){
  if(!mounted)return;
  if(alerts.status=='allowed')unawaited(_checkAlerts());
  setState((){_retryAt=null;_pollFailures=0;_pollSeconds=cfg.seconds('nearby');});
  _startTimers();
  _pollMaintenanceStatus();
  _checkForUpdate();
  final pending=_routesRequest;
  if(pending==null){_loadRoutes();}else{pending.whenComplete((){if(mounted)_loadRoutes();});}
  if(_autoEnabled&&!maintenanceMode){_auto();if(hasPlace&&!offline)unawaited(_load(auto:true));}
 }
 static const _alertsChannel = MethodChannel('noidabus/notifications');
 bool _fareOpen = false;
 Future<void> _consumeFare() async {
   if(!mounted)return;
   try {
     final pending = await _alertsChannel.invokeMethod<bool>('consumeFare');
     if(mounted && pending == true && !_fareOpen) await _cost();
   } on MissingPluginException { return; }
     on PlatformException { return; }
 }
 @override void dispose(){
   if(!kIsWeb && Platform.isAndroid) _alertsChannel.setMethodCallHandler(null);
   nearbyScroll.dispose();disconnect?.cancel();connection?.cancel();detailTick.dispose();config.removeListener(_configured);WidgetsBinding.instance.removeObserver(this);refreshTimer?.cancel();enrichmentTimer?.cancel();_visibilityTimer?.cancel();_playTimer?.cancel();searchTimer?.cancel();maintenanceTimer?.cancel();_heartbeatTimer?.cancel();_openRetry?.cancel();search.dispose();super.dispose();}

 @override
 void didChangeAppLifecycleState(AppLifecycleState state) {
  if (state == AppLifecycleState.paused || state == AppLifecycleState.inactive || state == AppLifecycleState.hidden) {
    _wasBackgrounded = true;
    _pausePlayback();
    refreshTimer?.cancel();
    enrichmentTimer?.cancel();
    return;
  }
  if (state == AppLifecycleState.resumed && _wasBackgrounded) {
    _wasBackgrounded = false;
    unawaited(_checkAlerts());
    _pruneExpiredBuses();

    unawaited(_checkForUpdate());
    unawaited(_loadRoutes());
    unawaited(_analyticsInitialized ? _recordAppOpen() : _initAnalytics());
    if (maintenanceMode) unawaited(_pollMaintenanceStatus());
    else if (_autoEnabled) _auto();
  }
}
 Future<void> _initApp() async {
  final prefs = await SharedPreferences.getInstance();
  if (!mounted) return;

  setState(() {
    savedStops=(prefs.getStringList('savedStops')??[]).toSet();
    localFailure=prefs.getString('localFailure');
    saver=prefs.getBool('saver')??false;
    favs = (prefs.getStringList('favs') ?? []).toSet();
    try{
      final stored=jsonDecode(prefs.getString('favouriteFixes')??'{}');
      for(final id in favs){
        final b=stored[id];
        if(b is Bus&&b['bus_id']==id&&coords(b)!=null&&(gpsAge(b)??3600)<3600){
          savedFixes[id]={...b,'is_stale':true,'data_stale':true};
        }
      }
    }catch(_){}


    tapVibration=interactionHaptics=prefs.getBool('interaction_haptics')??true;
    alertSound=prefs.getBool('nearby_alert_sound')??false;
    alertVibration=prefs.getBool('nearby_alert_vibration')??true;
    shareGpsArea = prefs.getBool(_gpsAreaPreference) ?? false;
  });

  if(!modeChosen&&prefs.getBool('simple_mode')==true)_mode(true,restore:true);
  unawaited(_initAnalytics());
 }
 Future<void> _initAnalytics() async {
  if(kIsWeb||_analyticsInitialized)return;
  _analyticsInitialized=true;
  try {
   await _prepareAnalyticsIdentity();
   try {
    analyticsAppVersion=(await PackageInfo.fromPlatform()).version;
   } catch (_) {}
   if(!kIsWeb&&Platform.isAndroid){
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
  } catch (_) {
   _analyticsInitialized=false;
   _scheduleOpenRetry();
  }
 }

 bool get _canReport => mounted && !_wasBackgrounded;

 void _scheduleOpenRetry() {
  if(!_canReport || _retryIndex >= _openRetrySeconds.length)return;
  _openRetry?.cancel();
  _openRetry=Timer(Duration(seconds:_openRetrySeconds[_retryIndex++]), (){
   if(!_canReport)return;
   if(!_analyticsInitialized){
    unawaited(_initAnalytics());
   }else{
    unawaited(_recordAppOpen(retry:true));
   }
  });
 }

 Future<void> _recordAppOpen({bool retry=false}) async {
  if(!_canReport || _openBusy)return;
  _openBusy=true;
  _openRetry?.cancel();
  if(!retry)_retryIndex=0;
  try {
   final prefs=await SharedPreferences.getInstance();
   if(!_canReport)return;
   // Send first open immediately, even when the regular open request stalls.
   if(prefs.getBool('analytics_first_open_tracked')??false){
    // Recover version reporting after an update without inflating open counts.
    if(!await _sendAnalytics(retry?'app_heartbeat':'app_open'))_scheduleOpenRetry();
   }else{
    if(!retry)unawaited(_sendAnalytics('app_open'));
    if(await _sendAnalytics('first_open')){
     await prefs.setBool('analytics_first_open_tracked',true);
    }else{
     _scheduleOpenRetry();
    }
   }
  } catch (_) {
   _scheduleOpenRetry();
  } finally {
   _openBusy=false;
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
  if(kIsWeb)return false;
  final visitor=analyticsVisitorId;
  if(visitor==null||visitor.isEmpty)return false;
  final now=DateTime.now();
  if(analyticsLastActivity==null||now.difference(analyticsLastActivity!)>const Duration(minutes:30)){
   analyticsSessionId=now.microsecondsSinceEpoch.toString()+'-'+hashCode.toString();
  }
  analyticsLastActivity=now;
  try {
   final headers=await _appHeaders({'Content-Type':'application/json','Accept':'application/json'});
   if(!mounted||(name=='app_heartbeat'&&_wasBackgrounded))return false;
   final response=await http.post(
    Uri.parse(cfg.url('event')),
    headers:headers,
    body:jsonEncode({
     'event_name':name,
     'path':name=='page_view'?(simple?'/simple.html':'/nearby.html'):name=='fleet_map_opened'?'/mobile/fleet':'/mobile',
     'session_id':analyticsSessionId,
     'visitor_id':visitor,
     'source':'android',
     'device_type':'mobile',
     'os':Platform.operatingSystem,
     'language':context.hindi?'hi':'en',
     'app_version':analyticsAppVersion,
     'metadata':{
      ...analyticsDeviceMetadata,
      'install_id':visitor,
      if(alerts.status!=null)'permission_status':alerts.status!,
      if(name=='app_open'&&startupMs!=null)'startup_ms':startupMs!,
      'mode':simple?'simple':'normal',
      'section':planning?'planner':'nearby',
      'distribution_channel':distributionChannel,
      if(parameters!=null)...Map<String,Object>.fromEntries(parameters.entries.where((e)=>e.key!='place')),
     },
    }),
   ).timeout(Duration(seconds:name=='first_open'?15:5));
   if(response.statusCode<200||response.statusCode>=300)return false;
   final body=jsonDecode(response.body);
   final accepted=body is Map<String,dynamic>&&body['success']==true;
   if(accepted&&name=='app_open')startupMs=null;
   return accepted;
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
    final source=cfg;
    final info = await PackageInfo.fromPlatform();
    if(!mounted)return;
    bool current()=>mounted && cfg.revision==source.revision && !maintenanceMode;
    Future<void> present(String offered,Future<void> Function() show)=>updateReminders.present(
      rules:source.data['updateReminders'],installed:info.version,channel:distributionChannel,
      offered:offered,current:current,show:show);
    if(storeDistribution){
      final policy=cfg.policy(distributionChannel);
      if(policy==null || !policy.announce || needsAndroidUpdate(info.version,policy.minimum) ||
         !needsAndroidUpdate(info.version,policy.published))return;
      final design=ServiceDesign.of(context,'optional');
      await present(policy.published,()=>showDialog<void>(context:context,builder:(ctx)=>AlertDialog(
        shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(design.radius)),
        icon:design.badge(Icons.system_update_rounded),
        title:Text(design.text('title',context.tr('Update available','अपडेट उपलब्ध है'))),
        content:Text([storeName(distributionChannel),policy.published,design.text('message','',limit:300)].join(' ').trim()),
        actions:[
          TextButton(onPressed:()=>Navigator.pop(ctx),child:Text(context.tr('Maybe later','बाद में'))),
          FilledButton(style:design.button,child:Text(design.text('action',context.tr('Update','अपडेट'),limit:24)),onPressed:()async{
            try{if(await launchUrl(policy.listing,mode:LaunchMode.externalApplication)){if(ctx.mounted)Navigator.pop(ctx);return;}}catch(_){}
            if(mounted)_toast(context.tr('Store unavailable','स्टोर नहीं खुला'));
          })])));
      return;
    }
    final decoded=await versionManifest(info.version);
    if(!mounted)return;
    if (decoded is! Map<String, dynamic>) return;

    final data = decoded;
    if(needsAndroidUpdate(info.version,data['minimum_version']?.toString()??'0.0.0'))return;
    final latest = data['notice_version']?.toString();
    if (latest == null || !RegExp(r'^\d+\.\d+\.\d+$').hasMatch(latest) || !_isVersionNewer(latest, info.version)) return;
    final message = data['notice_message']?.toString() ?? 'A newer version of Noida Bus Tracker is available.';
    final rawUrl = cfg.url(cfg.downloadKey(info.version));
    final updateUri = Uri.tryParse(rawUrl);
    final channels=await UpdateChannels.fetch();
    if(!mounted)return;
    final validUpdateUri = updateUri != null &&
        updateUri.scheme == 'https' &&
        [cfg.url('download'),cfg.url('legacy'),cfg.url('android-update.html')].contains(updateUri.toString());

    final design=ServiceDesign.of(context,'optional');
    await present(latest,()=>showDialog<void>(
      context: context,
      barrierDismissible: true,
      builder: (dialogContext) => PopScope(
        canPop: true,
        child: Dialog(
          backgroundColor: const Color(0xFF19192F),
          insetPadding: const EdgeInsets.symmetric(horizontal: 20, vertical: 24),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(design.radius)),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: SingleChildScrollView(child:Padding(
              padding: EdgeInsets.all(design.padding),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  design.badge(Icons.system_update_alt_rounded),
                  const SizedBox(height: 22),
                  Text(
                    design.text('title',context.tr('Update available','अपडेट उपलब्ध है')),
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
                    storeDistribution?'Noida Bus Tracker $latest is available. Check your app store for the reviewed update.':'Noida Bus Tracker version $latest is ready to install.',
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
                            design.text('message',message,limit:300),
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
                      style:design.button,
                      onPressed: storeDistribution?null:() async {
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
                            if(mounted)_toast('Download requested. Open the APK from your browser downloads and follow the installation prompts.');
                          }
                        } catch (_) {
                          if (dialogContext.mounted) {
                            await Clipboard.setData(ClipboardData(text: rawUrl));
                            _info('Could not open the APK link. It has been copied so you can open it in your browser.');
                          }
                        }
                      },
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          const Icon(Icons.download_rounded, size: 21),
                          const SizedBox(width: 9),
                          Flexible(child:Text(design.text('action',context.tr('Direct Download','डाउनलोड करें'),limit:24),textAlign:TextAlign.center)),
                          SizedBox(width: 8),
                          Icon(Icons.north_east_rounded, size: 17),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height:8),Theme(data:ThemeData.dark(useMaterial3:true),child:UpdateStoreButtons(channels:channels)),
                  ...[
                    const SizedBox(height: 7),
                    TextButton(
                      onPressed: () => Navigator.pop(dialogContext),
                      child: Text(context.tr('Maybe later','बाद में'), style: const TextStyle(color: Color(0xFFD3D9D0))),
                    ),
                  ],
                ],
              ),
            )),
          ),
        ),
      ),
    ));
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
  final policy=cfg.maintenanceAt(DateTime.now());
  if(policy!=null){
    _manifestPaused=true;
    _enableMaintenance(policy);
    return true;
  }
  if(_manifestPaused){_manifestPaused=false;_disableMaintenance();}
  if (maintenanceCheckRunning) return maintenanceMode;
  final revision=cfg.revision;
  maintenanceCheckRunning = true;

  try {
    final response = await http.get(
      Uri.parse('${cfg.url('maintenance')}?_=${DateTime.now().millisecondsSinceEpoch}'),
      headers: await _appHeaders({'Cache-Control': 'no-cache'}),
    ).timeout(const Duration(seconds: 5));

    if (!mounted || revision!=cfg.revision || response.statusCode != 200) return maintenanceMode;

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
    _toast(context.tr('Maintenance ended. Reconnecting to GPS…','रखरखाव पूरा हुआ। GPS से जुड़ रहे हैं…'));
    if(_autoEnabled)await _load(auto: true);
  }
}

 void _enableMaintenance(Map<String, dynamic> data) {
  final message = (data['message'] ?? 'We are making a few improvements. Please check back shortly.').toString();
  final rawExpiry = data['expires_at'];
  final expiry = rawExpiry is num ? rawExpiry.toInt() : int.tryParse(rawExpiry?.toString() ?? '');

  if(!mounted)return;
  refreshTimer?.cancel();
  enrichmentTimer?.cancel();
  maintenanceTimer?.cancel();
  maintenanceTimer = Timer.periodic(cfg.interval("urgent"), (_) => _pollMaintenanceStatus());

  if (!mounted) return;
  if (maintenanceMode && maintenanceMessage == message && maintenanceExpiresAt == expiry) return;

  setState(() {
     tripMarker=null;planning=false;
    maintenanceMode = true;
    maintenanceMessage = message;
    maintenanceExpiresAt = expiry;
    buses = [];
    selected = null;

    loading = false;
    error = null;
  });
}

 void _disableMaintenance() {
  if (!mounted || !maintenanceMode) return;
  maintenanceTimer?.cancel();
  maintenanceTimer = Timer.periodic(cfg.interval("maintenance"), (_) => _pollMaintenanceStatus());
  setState(() {
    maintenanceMode = false;
    maintenanceMessage = 'We are making a few improvements. Please check back shortly.';
    maintenanceExpiresAt = null;
  });
}

 Widget _maintenancePage() {
  final design=ServiceDesign.of(context,'maintenance');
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
                borderRadius: BorderRadius.circular(design.radius),
                side: BorderSide(color: Theme.of(context).dividerColor),
              ),
              child: Padding(
                padding: EdgeInsets.all(design.padding),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    design.badge(Icons.construction_rounded),
                    const SizedBox(height: 24),
                    Text(
                      design.text('title',context.tr('We’ll be back soon.','हम जल्द वापस आएँगे।')),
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
                    Text(
                      design.text('message',context.tr('Tracking is paused. We’ll check again automatically.','ट्रैकिंग रुकी है। हम अपने आप फिर जाँचेंगे।'),limit:300),
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 13, height: 1.5, color: Color(0xFF6B7280)),
                    ),
                    const SizedBox(height: 24),
                    SizedBox(
                      width: double.infinity,
                      child: FilledButton.icon(
                        onPressed: () async {await MobileConfig.refresh();if(mounted)await _pollMaintenanceStatus();},
                        icon: const Icon(Icons.refresh_rounded),
                        style:design.button,label:Text(design.text('action',context.tr('Check status','स्थिति जाँचें'),limit:24)),
                      ),
                    ),
                    const SizedBox(height: 10),
                    SizedBox(
                      width: double.infinity,
                      child: OutlinedButton.icon(
                        onPressed: _feedback,
                        icon: const Icon(Icons.feedback_outlined),
                        label: Text(context.tr('Feedback & suggestions','प्रतिक्रिया और सुझाव')),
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

 Future<void> _useCatalogue(String source) async {
  final catalogue=await compute(RouteCatalogue.parse,source);
  final parsedLines=await compute(linesFrom,source);
  if(catalogue.routes.isEmpty) throw const FormatException();
  if(mounted) setState(() {
    routeData=catalogue.routes;lines=parsedLines;
    mappedStops=catalogue.stops;
    if(selectedRouteId!=null && !routeData.any((r)=>r['id']==selectedRouteId)) selectedRouteId=null;
  });
 }

 Future<void> _loadRoutes() {
  return _routesRequest ??= _refreshRouteCatalogue().whenComplete(() {_routesRequest=null;});
 }

 Future<void> _refreshRouteCatalogue() async {
  try {
    final prefs=await SharedPreferences.getInstance();
    if(routeData.isEmpty) {
      try {
        final cached=prefs.getString('routeCatalogue');
        if(cached!=null){await _useCatalogue(cached);routeSource='Saved route catalogue · checking for updates';}
        else {await _useCatalogue(await rootBundle.loadString('assets/noida-network.json'));routeSource='Bundled route catalogue · checking for updates';}
      } catch (_) {try{await _useCatalogue(await rootBundle.loadString('assets/noida-network.json'));}catch(_) {}}
    }
    final revision=cfg.revision;
    final response=await http.get(Uri.parse(cfg.url('catalogue')),
      headers: {'Cache-Control':'no-cache'}).timeout(const Duration(seconds:10));
    if(revision!=cfg.revision)return;
    if(response.statusCode!=200){if(mounted)setState(()=>routeSource=routeData.isEmpty?'Route service unavailable':'Showing saved routes · online check unavailable');return;}
    final source=utf8.decode(response.bodyBytes);
    if(source!=prefs.getString('routeCatalogue')||routeData.isEmpty)await _useCatalogue(source);
    await prefs.setString('routeCatalogue',source);
    if(mounted)setState(()=>routeSource='Route catalogue checked online');
  } catch (_) {if(mounted)setState(()=>routeSource=routeData.isEmpty?'Route service unavailable':'Showing saved routes · offline');}
 }

 Future<void> _openFleet() async {
  if(_openingFleet)return;
  if(cfg.revision==0){_toast(context.tr('Offline · map unavailable','ऑफ़लाइन · मैप उपलब्ध नहीं'));return;}
  _openingFleet=true;
  if(!mounted){_openingFleet=false;return;}
  final source=cfg;
  final bar=_loadingNotice(context.tr('Checking Fleet Map…','फ़्लीट मैप की स्थिति देख रहे हैं…'));
  try {
    await enterFleet(context,hindi:context.hindi,check:()async{
      try{
        final uri=source.link('fleetStatus');
        if(uri==source.link('maintenance'))throw const FormatException();
        final r=await http.get(uri,headers:{'Cache-Control':'no-cache'},timeout:const Duration(seconds:5)).timeout(const Duration(seconds:6));
        if(r.statusCode!=200 || r.bodyBytes.length>65536)throw const FormatException();
        return utf8.decode(r.bodyBytes);
      }finally{if(mounted)bar.close();}
    },open:()async{
      if(!mounted||maintenanceMode||source.revision!=cfg.revision)return;
      unawaited(_analytics('fleet_map_opened'));
    final event=widget.event;
    await const MethodChannel('noidabus/fleet').invokeMethod<void>('open',{'hindi':context.hindi,'url':cfg.url('fleet.html'),'decks': [if(cfg.enabled('types')&&cfg.data['fleetTypes'] is Map) for(final e in (cfg.data['fleetTypes'] as Map).entries) if(e.value=='double'&&RegExp(r'^UP[0-9A-Z]{8}$').hasMatch(e.key.toString()))e.key.toString()],'origin':cfg.url('fleetOrigin'),'backup':cfg.url('fleetBackup'),'tiles':cfg.url('tiles'),'poll':cfg.seconds('fleet'),'statusPoll':cfg.seconds('status'),for(final name in ['fleetStatus','fleetBuses','fleet.html','support.html','data-sources.html','contact.html','privacy.html','event','area','demand','catalogue'])name:cfg.url(name),'analytics':true,'areaConsent':shareGpsArea,if(event!=null)...{'title':event.greeting.isEmpty?event.title:event.greeting,'id':event.id,'effect':event.effect,'color':event.colorHex,'accent':event.accentHex,'frost':widget.frost}});
    });
  } catch (_) {
    if (mounted) _toast(context.tr('The fleet map could not open. Please try again.','फ़्लीट मैप नहीं खुला। फिर कोशिश करें।'));
  } finally {_openingFleet=false;}
 }

 Future<void> _openRoutes() async {
  if (routeData.isEmpty) {await _showRouteLoad('Loading routes and stops…');}
  else unawaited(_loadRoutes());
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
            ? const Center(child: Text('Route data is unavailable right now.'))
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
                  Padding(padding:const EdgeInsets.symmetric(horizontal:12,vertical:6),child:Text(routeSource)),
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
                            unawaited(_tactile());
                            onMap(()=>map.fitCamera(CameraFit.coordinates(
                              coordinates: paths.expand((path) => path).toList(),
                              padding: const EdgeInsets.all(30),
                            )));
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
                              onMap(()=>_moveMap(point,16));await _set(point,name,true);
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
        _info(context.tr('Location permission is required for current location.','मौजूदा लोकेशन के लिए अनुमति दें।'));
      }
      return;
    }
    if (permission == LocationPermission.deniedForever) {
      if (mounted) {
        setState(() { permissionBlocked = true; locationLabel = 'Location permission is blocked'; error = 'Allow Location permission in app settings.'; });
        _info(context.tr('Location permission is blocked. Open app settings and allow Location.','ऐप सेटिंग्स में लोकेशन की अनुमति दें।'));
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
    await _set(LatLng(position.latitude, position.longitude), 'Current location', true);
  } on TimeoutException {
    if (mounted) {
      setState(() { locationLabel = 'GPS fix timed out'; error = 'Try again outdoors or check GPS.'; });
      _info(context.tr('GPS took too long to respond. Please try again.','GPS ने ज़्यादा समय लिया। फिर कोशिश करें।'));
    }
  } catch (_) {
    if (mounted) {
      setState(() { locationLabel = 'Location unavailable'; error = 'Could not get your current location. Try again.'; });
      _info(context.tr('Could not get your current location. Check GPS and Location permission.','लोकेशन नहीं मिली। GPS और अनुमति जाँचें।'));
    }
  } finally {
    if (mounted) setState(() => locating = false);
  }
}

 Future<void> _set(LatLng p,String label,bool load) async {setState(() { hasPlace=true;if(location!=p){buses=[];refreshed=null;previousFixes.clear();} location=p; locationLabel=label; selected=null; error=null; });if(tab==1||tab==2)WidgetsBinding.instance.addPostFrameCallback((_){if(mounted&&(tab==1||tab==2))_moveMap(p,14.5);});if(load){await _load();_auto();}}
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
  final period=math.max(_pollSeconds,cfg.seconds(saver?'saver':'nearby'));
  final next=period>10 ? now+math.max(period,_retrySeconds)*1000 : ((earliest-_pollPhaseMs+9999)~/10000)*10000+_pollPhaseMs;
  refreshTimer=Timer(Duration(milliseconds:next-now),() async {
    if(!mounted || _wasBackgrounded || maintenanceMode)return;
    if(!loading && _retrySeconds==0 && (tab!=0||following))await _load(auto:true);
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
  if(buses.isNotEmpty&&DateTime.now().second%15==0){setState((){});detailTick.value++;}
  if(tripMarker!=null&&!live(tripMarker!))setState(()=>tripMarker=null);
  final visible=buses.where(_busVisible).toList();
  if(visible.length==buses.length)return;
  setState((){
    buses=visible;
    if(selected!=null&&_find(selected!)==null){selected=null;trail=[];}
    // Retain follow intent while the bus has no visible fix.
  });
 }
 Future<void> _load({bool auto=false, bool enrichmentOnly=false}) async {
  if(offline||cfg.revision==0){
    if(!auto&&!enrichmentOnly)_toast(offline?context.tr('No internet. We’ll retry when connected.','इंटरनेट नहीं है। जुड़ते ही फिर कोशिश करेंगे।'):context.tr('Waiting for service settings…','सेवा की सेटिंग्स का इंतज़ार है…'));
    return;
  }
  if(!auto&&!enrichmentOnly&&_retrySeconds>0){_toast(context.tr('Retry in $_retrySeconds seconds','$_retrySeconds सेकंड बाद फिर कोशिश करें'));return;}
  if (loading || maintenanceMode || _retrySeconds>0 || (auto && _wasBackgrounded)) return;
  setState(() {loading=true;_manualRefresh=!auto&&!enrichmentOnly;});
  if (!auto && !enrichmentOnly && await _checkMaintenanceStatus()) {
    if(mounted)setState((){loading=false;_manualRefresh=false;});
    return;
  }
  if (!mounted || maintenanceMode) {
    if(mounted)setState((){loading=false;_manualRefresh=false;});
    return;
  }
  enrichmentTimer?.cancel();
  if (!enrichmentOnly) {
    enrichmentAttempts=0;
    // Count manual refresh actions; avoid a new analytics write every 10s.
    if (!auto) unawaited(_analytics('refresh', {'refresh_mode': 'manual'}));
  }
  final requestRevision=cfg.revision;
  final requestedLocation=location;
  final requestedRadius = radius;
  final latency=Stopwatch()..start();
  final u = Uri.parse(
    cfg.url('nearby') + '?lat=' +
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

    if(!mounted||offline||cfg.revision!=requestRevision)return;
    final d=await compute(decodeNearby,(lines:lines,bytes:r.bodyBytes,checkDiversion:cfg.enabled('diversion')));
    final next = List<dynamic>.from(d['buses'] ?? []).where(_busVisible).map((b)=>{...(b as Map), '_visibilityDeadline':_busVisibilityDeadline(b)}).toList();
    if (!mounted || offline || cfg.revision!=requestRevision || location!=requestedLocation || radius!=requestedRadius || maintenanceMode) return;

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
      buses = next;pin.observe(next);if(followed!=null&&_find(followed!)!=null)tripMarker=null;
      refreshed = DateTime.now();
      error = null;
    });

    if(!enrichmentOnly)_performance(latency,true,next);
    detailTick.value++;
    unawaited(_cacheFavourites());
    if(_manualRefresh){_toast(context.tr('GPS refreshed · ${next.length} nearby buses.','GPS अपडेट हुआ · आसपास ${next.length} बसें।'));unawaited(_tactile());}
    _scheduleEnrichment(next.any((b)=>b['enrichment_status']=='pending'),requestedLocation,requestedRadius);


    if (following && followed != null) {
      final bus = _find(followed!);
      if (bus != null) _center(bus, false);
    }
  } catch (failure) {
    if(offline)return;
    if (_retrySeconds==0) _backoff();
    if (mounted && cfg.revision==requestRevision && !maintenanceMode && location==requestedLocation && radius==requestedRadius) {
      if(!enrichmentOnly)_performance(latency,false,[]);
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
    if (mounted) { setState(() {loading=false;_manualRefresh=false;}); if(_autoEnabled && !maintenanceMode)_auto(); }
  }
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
    setState(()=>selected=id);
  }
  if(select){
   if(Navigator.canPop(context))Navigator.pop(context);
   onMap(()=>_moveMap(LatLng(a,o),16));
  }else if((tab==1||tab==2)&&mapKey.currentContext!=null){_moveMap(LatLng(a,o),16);}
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
 String? placeSearchFailure;
 Timer? _playTimer;
 List<LatLng> _playPoints=[];
 List<DateTime> _playTimes=[];
 int _playIndex=0;
 bool _favSaving=false;
 bool _openingFleet=false;
 bool _manualRefresh=false;
 Future<void> _showRouteLoad(String label)async{
   final bar=_loadingNotice(label);
   try{await _loadRoutes();}finally{if(mounted)bar.close();}
 }
 ScaffoldFeatureController<SnackBar,SnackBarClosedReason> _loadingNotice(String label){
   final messenger=ScaffoldMessenger.of(context)..hideCurrentSnackBar();
   return messenger.showSnackBar(SnackBar(content:Row(children:[
     TransitLoader(label:label,compact:true),const SizedBox(width:10),Expanded(child:Text(label))])));
 }
 void _toast(String message,{SnackBarAction? action}) {
   if (!mounted) return;
   final messenger=ScaffoldMessenger.of(context);
   messenger.hideCurrentSnackBar();
   messenger.showSnackBar(SnackBar(content:Text(message),action:action));
 }
 void _stopPlayback() {
   _playTimer?.cancel(); _playTimer=null;
   if(mounted)setState((){_playPoints=[];_playTimes=[];_playIndex=0;});
 }
 void _pausePlayback() {
   _playTimer?.cancel(); _playTimer=null;
   if(mounted)setState((){});
 }
 void _resumePlayback() {
   if(_playPoints.length<2||_playTimer!=null)return;
   if(_playIndex>=_playPoints.length-1)_playIndex=0;
   if(tab==1||tab==2)_moveMap(_playPoints[_playIndex],16);
   _playTimer=Timer.periodic(const Duration(milliseconds:450),(timer){
     if(!mounted){timer.cancel();return;}
     if(_wasBackgrounded||_playIndex>=_playPoints.length-1){_pausePlayback();return;}
     setState(()=>_playIndex++);
     if(tab==1||tab==2)_moveMap(_playPoints[_playIndex],16);
     if(_playIndex>=_playPoints.length-1)_pausePlayback();
   });
   setState((){});
 }
 Widget _playbackControls() {
   final finished=_playIndex==_playPoints.length-1;
   final elapsed=_playTimes.length==_playPoints.length?_playTimes[_playIndex].difference(_playTimes.first):null;
   return Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(children:[
     const Text('Recorded GPS playback · not live'),
     Text('Fix ${_playIndex+1} of ${_playPoints.length}${finished?' · Complete':''}${elapsed==null?'':' · ${elapsed.inMinutes}m ${elapsed.inSeconds%60}s elapsed'}'),
     Slider(value:_playIndex.toDouble(),max:(_playPoints.length-1).toDouble(),divisions:_playPoints.length-1,onChanged:(v){
       _pausePlayback();setState(()=>_playIndex=v.round());_moveMap(_playPoints[_playIndex],16);
     }),
     Wrap(spacing:8,children:[
       TextButton(onPressed:_playTimer==null?_resumePlayback:_pausePlayback,child:Text(_playTimer==null?(finished?'Play again':'Resume'):'Pause')),
       TextButton(onPressed:(){_pausePlayback();setState(()=>_playIndex=0);onMap(()=>_moveMap(_playPoints.first,16));},child:const Text('Replay from start')),
       TextButton(onPressed:_stopPlayback,child:const Text('Exit')),
     ])
   ])));
 }
 int _placeSearchGeneration=0;
 String _normalizePlace(String value)=>stopQuery(value).replaceAll(RegExp(r'[^a-z0-9]+'),' ').trim()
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
   placeSearchFailure=null;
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
       final response=await http.get(Uri.parse(cfg.url('search')+'?q='+Uri.encodeQueryComponent(v.trim())),headers:await _appHeaders()).timeout(const Duration(seconds:13));
       if(!mounted||generation!=_placeSearchGeneration)return;
       if(response.statusCode!=200){
         setState(()=>placeSearchFailure='Online search temporarily unavailable. Local matches are shown when available.');
         return;
       }
       final data=jsonDecode(response.body);
       final local=_localSearchResults(query);
       final names=local.map((item)=>_normalizePlace(item['name'].toString())).toSet();
       final merged=<dynamic>[...local];
       for(final item in (data['results'] as List? ?? [])){
         final name=item['name']?.toString().trim()??'';
         final lat=double.tryParse(item['latitude'].toString()),lon=double.tryParse(item['longitude'].toString());
         if(item['kind']=='route'||name.isEmpty||lat==null||lon==null||!(lat>=28.10&&lat<=28.80&&lon>=77.20&&lon<=77.75)||!names.add(_normalizePlace(name)))continue;
         merged.add(item);
       }
       setState(()=>suggestions=merged.take(9).toList());
     }catch(_){
       if(mounted&&generation==_placeSearchGeneration)setState((){
         suggestions=_localSearchResults(query);
         placeSearchFailure='Could not reach online search. Check your connection and try again.';
       });
     }finally{
       if(mounted&&generation==_placeSearchGeneration)setState(()=>placeSearching=false);
     }
   });
 }

 Future<void> _recordSearchArea(double lat,double lon) async {
  if(!lat.isFinite||!lon.isFinite||lat.abs()>90||lon.abs()>180)return;
  double cell(double v)=>(v/.05).round()*5/100;
  try {
    await http.post(Uri.parse(cfg.url('area')),
      headers: {'Content-Type':'application/json'},
      body:jsonEncode({'latitude':cell(lat),'longitude':cell(lon),'source':'android'})).timeout(const Duration(seconds:5));
  } catch (_) {}
 }
 Future<void> _pick(dynamic x)async{_cancelPlaceSearch();unawaited(_analytics('place_search', {'place': x['name'].toString()}));final a=double.tryParse(x['latitude'].toString()),o=double.tryParse(x['longitude'].toString());if(a==null||o==null)return;unawaited(_recordSearchArea(a,o));search.text=x['name'].toString();FocusScope.of(context).unfocus();setState(()=>suggestions=[]);await _set(LatLng(a,o),x['name'].toString(),true);}
 void _tap(TapPosition _,LatLng p){
  if(movePin){
    _set(p,'Selected map location',true);
    setState(()=>movePin=false);
    return;
  }
  _clearBusSelection();
}
 Future<void> _fav(String id) async {
   if(_favSaving)return;
   _favSaving=true;
   final existed=favs.contains(id);
   final previous=Set<String>.from(favs);
   final next=Set<String>.from(favs);
   if(existed){next.remove(id);}else{next.add(id);}
   setState(()=>favs=next);detailTick.value++;
   try{
     final prefs=await SharedPreferences.getInstance();
     if(!await prefs.setStringList('favs',next.toList()))throw StateError('Save failed');
     unawaited(_cacheFavourites(force:true));
     unawaited(_analytics(existed?'favorite_removed':'favorite_added',{'bus_id':id}));
     unawaited(_tactile());
     _toast(existed?context.tr('Favourite removed','पसंदीदा से हटाया'):context.tr('Favourite saved','पसंदीदा में जोड़ा'),action:SnackBarAction(label:context.tr('Undo','वापस लें'),onPressed:(){if(mounted && favs.contains(id)!=existed)unawaited(_fav(id));}));
   }catch(_){
     if(mounted)setState(()=>favs=previous);
     _toast('Could not save favourites. Try again.');
   }finally{_favSaving=false;}
 }
 DateTime? _lastPerf;
 void _performance(Stopwatch clock,bool success,List<dynamic> feed){
   if(!mounted||(_lastPerf!=null&&DateTime.now().difference(_lastPerf!)<const Duration(minutes:2)))return;
   _lastPerf=DateTime.now();
   unawaited(_analytics('nearby_performance',{'latency_ms':clock.elapsedMilliseconds,'ok':success,
     'total':feed.length,'stale':feed.where((b)=>!live(b)).length}));
 }
 final pin=TrackingPin();
 String? get followed=>pin.id;
 bool get following=>pin.id!=null;
 final _trackedTime=Stopwatch();
 String _entry='card';
 void _stopTracking(){
   if(!following)return;
   unawaited(_analytics('bus_follow_toggled',{'bus_id':followed!,'following':false,
     'entry':_entry,'duration_seconds':_trackedTime.elapsed.inSeconds}));
   _trackedTime.stop();
   setState((){pin.clear();selected=null;tripMarker=null;});
 }
 void _follow(dynamic raw,{String entry='card'}){
   final b=Bus.from(raw),id=b['bus_id'].toString();
   if(followed==id && entry=='card'){_stopTracking();return;}
   final starting=!following;
   if(!pin.start(b)){
     _toast(context.tr('Stop tracking $followed first','पहले $followed की ट्रैकिंग रोकें'));return;
   }
   if(starting){
     _trackedTime..reset()..start();_entry=entry;
     unawaited(_analytics('bus_follow_toggled',{'bus_id':id,'following':true,'entry':entry,
       'mode':simple?'simple':'normal','vehicle_type':vehicleType(id),'live_fix':live(b)}));
     unawaited(_tactile());
   }
   if(_playPoints.isNotEmpty)_stopPlayback();
   setState((){selected=id;if(entry=='planner')tripMarker=b;});
   if(entry=='planner'){
     final point=coords(b);
     if(point!=null)onMap((){_set(point,id,true);_moveMap(point,15);});
   }else if(entry=='map'){
     final point=coords(b);
     if(point!=null)_moveMap(point,16);
   }else{_center(b,true);}
 }
 Widget _pinnedBar(){
   final b=_find(followed!)??tripMarker;
   final fresh=b!=null&&live(b)&&!offline;
   final t=context.tr,c=Theme.of(context).colorScheme;
   return Material(color:c.primaryContainer,child:Padding(padding:const EdgeInsets.symmetric(horizontal:12),child:Row(children:[
     Icon(Icons.push_pin_rounded,size:18,color:c.onPrimaryContainer),const SizedBox(width:8),
     Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
       Text(followed!,style:TextStyle(fontWeight:FontWeight.bold,color:c.onPrimaryContainer)),
       Text(fresh?t('Tracking','ट्रैकिंग चालू'):t('Waiting for GPS','GPS का इंतज़ार'),style:TextStyle(fontSize:12,color:c.onPrimaryContainer))])),
     TextButton(key:const ValueKey('stopPin'),onPressed:_stopTracking,child:Text(t('Stop tracking','ट्रैकिंग रोकें')))
   ])));
 }
 void _trail(dynamic b){unawaited(_analytics('movement_trail_opened', {'bus_id':b['bus_id'].toString()}));final p=history[b['bus_id'].toString()]??[];if(p.length<2){_info('Movement trail requires at least two recorded GPS fixes. Currently available: ${p.length}.');return;}setState(()=>trail=List<LatLng>.from(p));onMap(()=>map.fitCamera(CameraFit.coordinates(coordinates:trail,padding:const EdgeInsets.all(45))));}
 void _play(dynamic b){
   final id=b['bus_id'].toString();
   unawaited(_analytics('playback_opened',{'bus_id':id}));
   final points=history[id]??[];
   if(points.length<2){_info('Playback needs at least two GPS fixes. Currently available: ${points.length}.');return;}
   _pausePlayback();
   setState((){_playPoints=List<LatLng>.from(points);_playTimes=List<DateTime>.from(historyTimes[id]??[]);_playIndex=0;});
   onMap(()=>_moveMap(_playPoints.first,16));
   if(!MediaQuery.of(context).disableAnimations)_resumePlayback();
 }
 void _eta(dynamic b){unawaited(_analytics('eta_requested', {'bus_id':b['bus_id'].toString()}));final minutes=!live(b)?null:int.tryParse(b['eta_minutes']?.toString()??'');final status=(b['eta_status']??'').toString();final next=(b['likely_next_stop']??b['likely_towards']??'next stop').toString();final last=(b['last_passed_stop']??b['last_stop']??'unavailable').toString();if(status=='not_ahead'){_info('This bus is not currently heading toward the selected location.');return;}if(minutes==null){_info('Last passed stop: '+last+'\\nNext stop: '+next+'\\nETA unavailable. '+(b['eta_label']??'Recent movement data is not sufficient for a reliable estimate.').toString());return;}_info('Last passed stop: '+last+'\\nNext stop: '+next+'\\nEstimated arrival: '+minutes.toString()+' min\\n'+(b['eta_label']??'Based on recent GPS movement.').toString());}
 Future<void> _share(dynamic b) async {
   final id=b['bus_id'].toString();
   final url=cfg.link('fleet.html',{'bus':id}).toString();
   try {
     await const MethodChannel('noidabus/fleet').invokeMethod<void>('share',url);
     unawaited(_analytics('bus_shared',{'bus_id':id}));
     _toast('Share sheet opened');
   } catch (_) {
     try{await Clipboard.setData(ClipboardData(text:url));_toast('Tracking link copied');}catch(_){_info('Could not share the tracking link. Open: $url');}
   }
 }
 void _report(dynamic b){
   unawaited(_analytics('report_opened',{'bus_id':b['bus_id'].toString()}));
   String? issue;
   bool sending=false, sent=false, failed=false;
   showDialog<void>(context:context,barrierDismissible:false,builder:(dialogContext)=>StatefulBuilder(builder:(context,update)=>PopScope(
     canPop:!sending,
     child:AlertDialog(
       title:Text('Report ${b['bus_id']}'),
       content:Column(mainAxisSize:MainAxisSize.min,children:[
         if(sent)...[const Icon(Icons.check_circle_outline,size:44),const Text('Report submitted. Thank you for helping improve bus data.')]
         else ...[
           const Text('Choose the issue. Your selected issue and bus ID will be sent to the project team.'),
           DropdownButton<String>(isExpanded:true,value:issue,hint:const Text('Select issue'),items:['Not moving','Wrong location','Already passed','Crowded'].map((value)=>DropdownMenuItem(value:value,child:Text(value))).toList(),onChanged:sending?null:(value)=>update(()=>issue=value)),
           if(sending)TransitLoader(label:context.tr('Sending report…','रिपोर्ट भेज रहे हैं…')),
           if(failed)const Text('Submission could not be confirmed. Check your connection before retrying; a previous attempt may have reached the server.')
         ]
       ]),
       actions:[
         TextButton(onPressed:sending?null:()=>Navigator.pop(dialogContext),child:Text(sent?'Done':'Cancel')),
         if(!sent)FilledButton(onPressed:sending||issue==null?null:() async {
           update((){sending=true;failed=false;});
           try{
             await _submitBusReport(b,issue!);
             if(dialogContext.mounted)update((){sending=false;sent=true;});
             unawaited(_tactile());
           }catch(_){
             if(dialogContext.mounted)update((){sending=false;failed=true;});
             unawaited(_tactile(error:true));
           }
         },child:Text(sending?'Sending…':failed?'Retry':'Submit report'))
       ]
     )
   )));
 }

 Future<void> _submitBusReport(dynamic bus, String issue) async {
  try {
    final response = await http.post(
      Uri.parse(cfg.url('report')),
      headers: await _appHeaders({'Content-Type': 'application/json', 'Accept': 'application/json'}),
      body: jsonEncode({
        'bus_id': bus['bus_id'].toString(),
        'report_type': issue.toLowerCase().replaceAll(' ', '_'),
        'value': issue,
        'note': 'Submitted from Android app',
        'consent': 'yes',
        'time': DateTime.now().toIso8601String(),
      }),
    ).timeout(const Duration(seconds: 12));
    final data = jsonDecode(response.body);
    if (response.statusCode < 200 || response.statusCode >= 300 || data is! Map<String, dynamic> || data['success'] != true) {
      throw Exception(data is Map<String, dynamic> ? data['detail']?.toString() : 'Report submission failed');
    }
    unawaited(_analytics('report_submitted', {'bus_id': bus['bus_id'].toString(), 'report_type': issue}));
  } catch (_) {
    rethrow;
  }
 }
 void _info(String s){if(!mounted)return;showDialog(context:context,builder:(c)=>AlertDialog(title:const Text('Noida Bus Tracker'),content:Text(s),actions:[TextButton(onPressed:()=>Navigator.pop(c),child:const Text('OK'))]));}
 void _openFavourites() {
  unawaited(_analytics('favorites_opened'));
  final t=context.tr;

  showModalBottomSheet(
    context: context,
    showDragHandle: true,
    builder: (c) => SafeArea(
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          ListTile(title:Text(t('Favourite stops','पसंदीदा स्टॉप'),style:Theme.of(context).textTheme.titleLarge),trailing:IconButton(onPressed:(){Navigator.pop(c);_chooseSavedStop();},tooltip:t('Save a stop','स्टॉप सेव करें'),icon:const Icon(Icons.add_location_alt_outlined))),
          for(final name in savedStops)ListTile(leading:const Icon(Icons.location_on_outlined),title:Text(name),onTap:(){
            final point=mappedStops[name];Navigator.pop(c);if(point==null){_toast(t('Stop unavailable','स्टॉप उपलब्ध नहीं है'));return;}
            if(planning)_subpage(false);_set(point,name,true);
          },trailing:IconButton(onPressed:(){Navigator.pop(c);_saveStop(name);},icon:const Icon(Icons.star))),
          ListTile(title:Text(t('Favourite buses','पसंदीदा बसें'),style:Theme.of(context).textTheme.titleLarge)),
          if(favs.isEmpty)Text(t('Save a bus to find it here.','यहाँ देखने के लिए बस सेव करें।')),
          for(final id in favs)ListTile(leading:const Icon(Icons.star),title:Text(id),
            subtitle:Text(_savedBus(id)==null?t('Outside nearby results','आसपास की सूची में नहीं'):!live(_savedBus(id)!)?t('Last known GPS','पिछली लोकेशन'):t('View details','विवरण देखें')),
            onTap:_savedBus(id)==null?null:(){final b=_savedBus(id);Navigator.pop(c);if(b!=null)details(b);},trailing:IconButton(onPressed:(){Navigator.pop(c);_fav(id);},icon:const Icon(Icons.delete_outline)))
        ])));
 }

 Future<void> _openWebsitePage(String page) async {
  final uri = cfg.link(page);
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
    await http.post(Uri.parse(cfg.url('demand')),
      headers: headers,
      body: jsonEncode({'latitude': cell(lat), 'longitude': cell(lon),
        'visitor_id': visitor, 'source': 'android', 'consent': true}),
    ).timeout(const Duration(seconds: 10));
  } catch (_) {}
 }

 Future<void> _feedback({String diagnostic=''}) async {
  final t=context.tr;
  unawaited(_analytics('feedback_opened'));
  final messageController = TextEditingController(text:diagnostic);
  final emailController = TextEditingController();
  String rating = '';
  String type = diagnostic.isEmpty?'':'bug';
  String status = '';
  bool sending = false;

  await showDialog<void>(
    context: context,
    builder: (dialogContext) => StatefulBuilder(
      builder: (context, setDialogState) => AlertDialog(
        title: Text(t('Help us improve','सुझाव भेजें')),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              FeedbackRating(
                rating: int.tryParse(rating) ?? 0,
                onChanged: sending ? null : (value) => setDialogState(() => rating = value.toString()),
              ),
              const SizedBox(height: 10),
              DropdownButtonFormField<String>(
                initialValue: type.isEmpty ? null : type,
                decoration: InputDecoration(labelText: t('Category *','श्रेणी *')),
                items: [
                  DropdownMenuItem(value: 'feature', child: Text(t('Feature suggestion','नया फ़ीचर'))),
                  DropdownMenuItem(value: 'design', child: Text(t('Design and usability','डिज़ाइन और उपयोग'))),
                  DropdownMenuItem(value: 'general', child: Text(t('General','सामान्य'))),
                  DropdownMenuItem(value: 'location', child: Text(t('Location / map','लोकेशन / मैप'))),
                  DropdownMenuItem(value: 'bus-data', child: Text(t('Bus data / accuracy','बस की जानकारी'))),
                  DropdownMenuItem(value: 'performance', child: Text(t('Speed / performance','ऐप की गति'))),
                  DropdownMenuItem(value: 'bug', child: Text(t('Bug or problem','तकनीकी समस्या'))),
                  DropdownMenuItem(value: 'other', child: Text(t('Other','अन्य'))),
                ],
                onChanged: sending ? null : (value) { if (value != null) setDialogState(() => type = value); },
              ),
              const SizedBox(height: 10),
              TextField(
                controller: emailController,
                enabled: !sending,
                keyboardType: TextInputType.emailAddress,
                autofillHints: const [AutofillHints.email],
                maxLength: 254,
                decoration: InputDecoration(labelText: t('Email address *','ईमेल पता *'), hintText: 'you@example.com', helperText: t('For feedback-related replies only.','केवल आपके सुझाव के जवाब के लिए।'), border: OutlineInputBorder()),
              ),
              const SizedBox(height: 10),
              TextField(
                enabled: !sending,
                controller: messageController,
                maxLength: 1500,
                minLines: 3,
                maxLines: 6,
                decoration: InputDecoration(
                  labelText: t('Your feedback *','आपका सुझाव *'),
                  hintText: t('What should we improve?','हम क्या बेहतर करें?'),
                  border: OutlineInputBorder(),
                ),
              ),
              Text(t('We use your email for acknowledgement and follow-up, not marketing.','ईमेल का उपयोग पुष्टि और जवाब के लिए होगा।'), style: TextStyle(fontSize: 12)),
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
            child: Text(t('Cancel','रद्द करें')),
          ),
          FilledButton(
            onPressed: sending ? null : () async {
              final message = messageController.text.trim();
              final email = emailController.text.trim();
              if (rating.isEmpty || type.isEmpty || !RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(email)) {
                setDialogState(() => status = t('Choose a rating and category and enter a valid email.','रेटिंग और श्रेणी चुनें और सही ईमेल भरें।'));
                return;
              }
              if (message.isEmpty) {
                setDialogState(() => status = t('Enter a suggestion before sending.','पहले अपना सुझाव लिखें।'));
                return;
              }
              setDialogState(() { sending = true; status = t('Sending…','भेज रहे हैं…'); });
              try {
                final response = await http.post(
                  Uri.parse(cfg.url('feedback')),
                  headers: await _appHeaders({'Content-Type': 'application/json', 'Accept': 'application/json'}),
                  body: jsonEncode({
                    'rating': rating,
                    'email': email,
                    'feedback_type': type,
                    'message': message,
                    'time': DateTime.now().toIso8601String(),
                  }),
                ).timeout(const Duration(seconds: 30));
                final data = jsonDecode(response.body);
                if (response.statusCode < 200 || response.statusCode >= 300 || data is! Map<String, dynamic> || data['success'] != true) {
                  throw Exception(data is Map<String, dynamic> ? data['detail']?.toString() : 'Feedback submission failed');
                }
                unawaited(_analytics('feedback_submitted', {'feedback_type': type, 'rating': rating}));
                if (dialogContext.mounted) Navigator.pop(dialogContext);
                if (mounted) {
                  unawaited(_tactile());
                  final reference=data['reference']?.toString();
                  final trackable=reference!=null&&RegExp(r'^[a-f0-9]{32}$').hasMatch(reference);
                  if(trackable){try{final prefs=await SharedPreferences.getInstance();final refs=<String>[reference,...(prefs.getStringList('feedback_receipts_v1')??[]).where((r)=>r!=reference)];await prefs.setStringList('feedback_receipts_v1',refs.take(20).toList());}catch(_){}}
                  if(!mounted)return;
                  final ack=data['acknowledgement']=='accepted'
                    ? 'Confirmation email accepted for delivery. Check your inbox or spam folder.'
                    : 'Confirmation email not confirmed. Your feedback was accepted; no need to submit again.';
                  unawaited(showDialog<void>(context: this.context,builder:(receiptContext)=>AlertDialog(
                    icon: const Icon(Icons.check_circle_rounded,color:Colors.green,size:64),
                    title: Text(t('Feedback received!','सुझाव मिल गया!')),
                    content: SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,crossAxisAlignment:CrossAxisAlignment.start,children:[
                      Text(t('Thank you for helping improve Noida Bus Tracker. Your feedback has been accepted for delivery.','धन्यवाद! आपका सुझाव दर्ज हो गया है।')),
                      if(trackable) ...[
                        const SizedBox(height:16),
                        Text(t('Your private feedback reference','आपका निजी संदर्भ नंबर')),
                        SelectableText(reference),
                        TextButton.icon(onPressed:() async {
                          try {
                            await Clipboard.setData(ClipboardData(text:reference));
                            if(receiptContext.mounted) _toast('Reference copied.');
                          } catch (_) {if(receiptContext.mounted) _toast('Select and copy the reference manually.');}
                        },icon:const Icon(Icons.copy),label:Text(t('Copy reference','नंबर कॉपी करें'))),
                        OutlinedButton.icon(onPressed:() async {
                          try {
                            final opened=await launchUrl(cfg.link('community.html').replace(fragment:reference),mode:LaunchMode.externalApplication);
                            if(!opened&&receiptContext.mounted)_toast('Could not open the link. Use your reference on the website.');
                          } catch (_) {if(receiptContext.mounted)_toast('Could not open the tracking link.');}
                        },icon:const Icon(Icons.open_in_new),label:Text(t('Track feedback','स्थिति देखें'))),
                      ] else const Padding(padding:EdgeInsets.only(top:12),child:Text('Reference tracking is currently unavailable.')),
                      const SizedBox(height:12),Text(ack),
                    ])),
                    actions:[FilledButton(onPressed:()=>Navigator.pop(receiptContext),child:Text(t('Done','हो गया')))],
                  )));

                }
              } catch (_) {
                if(dialogContext.mounted)setDialogState(() { sending = false; status = t('Could not confirm feedback submission. Check your connection before retrying.','भेजने की पुष्टि नहीं हुई। इंटरनेट जाँचें।'); });
              }
            },
            child: sending ? TransitLoader(compact:true,label:t('Sending…','भेज रहे हैं…')) : Text(t('Send feedback','सुझाव भेजें')),
          ),
        ],
      ),
    ),
  );

  messageController.dispose();
  emailController.dispose();
 }

 void _settings() {
  unawaited(_analytics('settings_opened'));
  var currentDark = widget.dark;
  var black=widget.amoled;
  var frostOn=widget.frost;
  var palette = widget.palette;

  var areaEnabled = shareGpsArea;
  var hapticsEnabled=interactionHaptics, soundEnabled=alertSound, vibrationEnabled=alertVibration;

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
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 12, 20, 8),
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: Text(
                      context.tr('App settings','ऐप सेटिंग्स'),
                      style: TextStyle(
                        fontSize: 21,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                ),
                SwitchListTile(secondary:const Icon(Icons.battery_saver_outlined),title:Text(context.tr('Save data & battery','डेटा और बैटरी बचाएँ')),value:saver,onChanged:(v)async{
                  setState(()=>saver=v);setSheetState((){});if(_autoEnabled)_auto();await(await SharedPreferences.getInstance()).setBool('saver',v);
                }),
                SwitchListTile(secondary:const Icon(Icons.brightness_2_outlined),title:const Text('AMOLED'),value:black&&currentDark,onChanged:(v){widget.black();setSheetState((){black=v;currentDark=true;});}),
                if(localFailure!=null)ListTile(leading:const Icon(Icons.bug_report_outlined),
                  title:Text(context.tr('Review last app error','पिछली त्रुटि की रिपोर्ट देखें')),
                  subtitle:Text(localFailure!),onTap:(){Navigator.pop(sheetContext);_feedback(diagnostic:localFailure!);},
                  trailing:IconButton(tooltip:context.tr('Dismiss','हटाएँ'),icon:const Icon(Icons.close),onPressed:()async{
                    await (await SharedPreferences.getInstance()).remove('localFailure');
                    if(sheetContext.mounted)setSheetState(()=>localFailure=null);
                  })),
                if(widget.event!=null)SwitchListTile(secondary:const Icon(Icons.ac_unit),title:Text(context.tr('Seasonal effects','मौसमी प्रभाव')),subtitle:Text(context.tr('Frost, colours and decorative animation','बर्फ़, रंग और ऐनिमेशन')),value:frostOn,onChanged:(value) async {await widget.toggleFrost?.call();if(sheetContext.mounted)setSheetState(()=>frostOn=value);}),
                ListTile(leading:const Icon(Icons.insights_outlined),title:Text(context.tr('Usage analytics','ऐप का उपयोग')),subtitle:Text(context.tr('Required for app use. Shares app activity, installation ID and device details. GPS area sharing is separate.','ऐप चलाने के लिए गतिविधि, इंस्टॉलेशन आईडी और डिवाइस की जानकारी भेजी जाती है। GPS क्षेत्र साझा करना अलग है।'))),
                ListTile(leading:const Icon(Icons.receipt_long),title:Text(context.tr('My feedback','मेरी प्रतिक्रिया')),subtitle:Text(context.tr('Track previous feedback','पिछली प्रतिक्रिया देखें')),onTap:(){Navigator.pop(sheetContext);_feedbackHistory();}),
                ListTile(
                  leading: Icon(
                    currentDark
                        ? Icons.dark_mode
                        : Icons.light_mode_outlined,
                  ),
                  title: Text(context.tr('Dark mode','डार्क मोड')),
                  subtitle: Text(currentDark ? 'On' : 'Off'),
                  trailing: Switch(
                    value: currentDark,
                    onChanged: (value) async {
                      try{await widget.toggle();if(sheetContext.mounted)setSheetState(()=>currentDark=value);_toast('Theme preference saved');}
                      catch(_){_toast('Could not save theme');}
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
                    onChanged:(value) async {if(value!=null){try{await widget.choose(value);if(sheetContext.mounted)setSheetState(()=>palette=value);_toast('Colour palette saved');}catch(_){_toast('Could not save palette');}}},
                  )),
                AnimatedContainer(duration:motionTime(context,250),margin:const EdgeInsets.symmetric(horizontal:20,vertical:6),padding:const EdgeInsets.all(16),decoration:BoxDecoration(color:(appPalettes[palette]??Theme.of(context).colorScheme.primary).withValues(alpha:.18),borderRadius:BorderRadius.circular(14),border:Border.all(color:appPalettes[palette]??Theme.of(context).colorScheme.primary)),child:Row(children:[Icon(Icons.directions_bus,color:appPalettes[palette]),const SizedBox(width:12),Expanded(child:Text('Preview · $palette'))])),
                SwitchListTile(title:Text(context.tr('Interaction haptics','छूने पर कंपन')),subtitle:Text(context.tr('Optional tactile feedback for manual actions','बटन दबाने पर हल्का कंपन')),value:hapticsEnabled,onChanged:(value) async {
                  try{if(!await (await SharedPreferences.getInstance()).setBool('interaction_haptics',value))throw StateError('Save failed');
                    if(mounted)setState(()=>tapVibration=interactionHaptics=value);
                    if(sheetContext.mounted)setSheetState(()=>hapticsEnabled=value);
                    _toast('Interaction feedback preference saved');
                  }catch(_){_toast('Could not save preference');}
                }),
                SwitchListTile(title:Text(context.tr('Nearby alert sound','पास की बस का अलर्ट')),value:soundEnabled,onChanged:(value) async {
                  try{if(!await (await SharedPreferences.getInstance()).setBool('nearby_alert_sound',value))throw StateError('Save failed');
                    if(mounted)setState(()=>alertSound=value);
                    if(sheetContext.mounted)setSheetState(()=>soundEnabled=value);
                    _toast('Alert sound preference saved');
                  }catch(_){_toast('Could not save preference');}
                }),
                SwitchListTile(title:Text(context.tr('Nearby alert vibration','अलर्ट पर कंपन')),value:vibrationEnabled,onChanged:(value) async {
                  try{if(!await (await SharedPreferences.getInstance()).setBool('nearby_alert_vibration',value))throw StateError('Save failed');
                    if(mounted)setState(()=>alertVibration=value);
                    if(sheetContext.mounted)setSheetState(()=>vibrationEnabled=value);
                    _toast('Alert vibration preference saved');
                  }catch(_){_toast('Could not save preference');}
                }),
                ListTile(enabled:false,leading:const Icon(Icons.card_giftcard_outlined),
                  title:Text(context.tr('Refer & Earn','रेफ़र करें और कमाएँ')),
                  subtitle:Text(context.tr('Coming soon','जल्द आ रहा है')),trailing:const Icon(Icons.lock_outline_rounded,size:18)),
                ListTile(leading:const Icon(Icons.notifications_outlined),title:Text(context.tr('Notification permission','नोटिफ़िकेशन की अनुमति')),onTap:() async {
                  Navigator.pop(sheetContext);
                  await NotificationReminder.settings();
                }),
                ListTile(leading:const Icon(Icons.notifications_active_outlined),title:Text(context.tr('Trip alerts','सफ़र अलर्ट')),onTap:(){Navigator.pop(sheetContext);_mode(true,openPlanner:true);}),
                ListTile(
                  leading: const Icon(Icons.new_releases_outlined),
                  title: const Text("What's New & Community"),
                  subtitle: Text(context.tr('Release notes and feedback updates','नए बदलाव और प्रतिक्रिया')),
                  onTap: () {Navigator.pop(sheetContext);_openWebsitePage('community.html');},
                ),
                ListTile(
                  leading: const Icon(Icons.feedback_outlined),
                  title: Text(context.tr('Feedback & suggestions','प्रतिक्रिया और सुझाव')),
                  subtitle: Text(context.tr('Send ideas or report app problems','सुझाव दें या समस्या बताएँ')),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    _feedback();
                  },
                ),
                SwitchListTile(
                  secondary: const Icon(Icons.location_searching_outlined),
                  title: Text(context.tr('Share approximate GPS area','अनुमानित GPS क्षेत्र साझा करें')),
                  subtitle: Text(context.tr('Optional: share a broad ~5 km area for coverage analytics when using current location. No background location tracking.','वैकल्पिक। सेवा का क्षेत्र समझने के लिए लगभग 5 किमी का इलाका साझा करें। बैकग्राउंड में लोकेशन नहीं ली जाती।')),
                  value: areaEnabled,
                  onChanged: (value) async {
                    setSheetState(() => areaEnabled = value);
                    await _setGpsAreaSharing(value);
                  },
                ),
                ListTile(
                  leading: const Icon(Icons.privacy_tip_outlined),
                  title: Text(context.tr('Privacy notice','गोपनीयता सूचना')),
                  subtitle: Text(context.tr('Analytics, location and data controls','ऐप उपयोग, लोकेशन और डेटा नियंत्रण')),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    _openWebsitePage('privacy.html');
                  },
                ),
                ListTile(
                  leading: const Icon(Icons.gavel_outlined),
                  title: Text(context.tr('Terms of use','इस्तेमाल की शर्तें')),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    _openWebsitePage('terms.html');
                  },
                ),
                ListTile(
                  leading: const Icon(Icons.storage_outlined),
                  title: Text(context.tr('Data sources','डेटा स्रोत')),
                  onTap: () {
                    Navigator.pop(sheetContext);
                    _openWebsitePage('data-sources.html');
                  },
                ),
                ListTile(
                  leading: const Icon(Icons.accessibility_new_outlined),
                  title: Text(context.tr('Accessibility','सुगम्यता')),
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

 final tripKey=GlobalKey<CommuteState>();
 List<Line> lines=[];
 double previousRadius=5;
 bool simple=false, offline=false, checking=false, modeChosen=false;

 StreamSubscription<dynamic>? connection;
 Timer? disconnect;
 bool hasPlace=false;
 void _connectionChanged(dynamic online){
   disconnect?.cancel();
   if(online==false){
     disconnect=Timer(const Duration(milliseconds:450),(){
       if(!mounted||offline)return;
       setState((){
         offline=true;
         buses=[for(final b in buses){...Bus.from(b),'is_stale':true,'data_stale':true,
           'prediction_applied':false,'prediction_available':false,'forecast_3m_available':false,
           'movement_is_current':false}];
         tripMarker=null;
       });
       detailTick.value++;
       unawaited(_tactile(error:true));
     });
   }else if(online==true&&offline&&mounted){
     setState(()=>offline=false);
     _toast(context.tr('Back online · checking for updates','इंटरनेट वापस आ गया · अपडेट देख रहे हैं'));
     unawaited(_retryLive());
   }
 }
 Future<void> _retryLive() async {
   if(checking||maintenanceMode)return;
   setState(()=>checking=true);
   try{
     await MobileConfig.refresh();
     if(!mounted||offline||maintenanceMode)return;
     if(cfg.revision==0){_toast(context.tr('Service settings unavailable. We’ll retry automatically.','सेटिंग्स नहीं मिलीं। अपने आप फिर कोशिश करेंगे।'));return;}
     if(hasPlace&&!loading)await _load(auto:true);
     if(mounted&&tab==0)await tripKey.currentState?.refresh();
   }finally{
     if(mounted)setState(()=>checking=false);
   }
 }
 final modeWipe=GlobalKey<ModeWipeState>();
 void _mode(bool value,{bool restore=false,bool openPlanner=false}){
   if(!mounted)return;
   if(simple==value){if(openPlanner)_subpage(true);return;}
   if(!restore){
     modeChosen=true;
     unawaited(_tactile());
   }
   void commit(){
     if(!mounted)return;
     _applyMode(value,restore);
     if(openPlanner)_subpage(true);
   }
   final wipe=modeWipe.currentState;
   if(restore||wipe==null){commit();}else{wipe.switchMode(value,commit);}
 }
 void _applyMode(bool value,bool restore){
   FocusScope.of(context).unfocus();
   final reload=hasPlace&&radius!=(value?5:previousRadius);
   setState((){
     simple=value;
     if(value){
       previousRadius=radius;

       radius=5;

       movePin=false;

     }else{radius=previousRadius;}
     planning=false;if(reload){buses=[];refreshed=null;}
   });
   if(reload)unawaited(_load(auto:true));
   if(!restore){
     unawaited(_analytics('page_view',{'screen':value?'simple':'normal'}));
     SharedPreferences.getInstance().then((p)=>p.setBool('simple_mode',value));
   }
 }
 Widget _modeBar(){
   final t=context.tr;
   final colors=Theme.of(context).colorScheme;
   return Material(color:colors.surface,child:SafeArea(top:false,bottom:true,
     child:Padding(padding:const EdgeInsets.fromLTRB(14,5,14,4),child:Center(heightFactor:1,
       child:ConstrainedBox(constraints:const BoxConstraints(maxWidth:410),child:DecoratedBox(
         decoration:BoxDecoration(color:colors.surfaceContainerHighest,borderRadius:BorderRadius.circular(28)),
         child:Row(children:[for(final isSimple in [false,true])
           Expanded(child:Semantics(selected:simple==isSimple,child:Padding(
             padding:const EdgeInsets.all(3),child:TextButton.icon(
               key:ValueKey(isSimple?'simpleMode':'normalMode'),
               style:TextButton.styleFrom(minimumSize:const Size(0,48),padding:const EdgeInsets.symmetric(horizontal:6),
                 backgroundColor:simple==isSimple?colors.primary:Colors.transparent,
                 foregroundColor:simple==isSimple?colors.onPrimary:colors.onSurfaceVariant),
               onPressed:()=>_mode(isSimple),
               icon:Icon(isSimple?Icons.near_me_rounded:Icons.grid_view_rounded,size:18),
               label:Text(isSimple?t('Simple Mode','सरल मोड'):t('Normal','सामान्य'),textAlign:TextAlign.center)
             ))))
         ])))))));
 }
 Widget _notice(){
   final t=context.tr;
   final colors=Theme.of(context).colorScheme;
   final missing=cfg.revision==0;
   if(!offline&&!missing)return const SizedBox.shrink();
   return Semantics(liveRegion:true,child:Material(color:colors.errorContainer,
     child:Padding(padding:const EdgeInsets.symmetric(horizontal:12,vertical:6),
       child:Row(children:[
         if(!offline&&checking)const TransitLoader(label:'Connecting',compact:true)else Icon(offline?Icons.wifi_off:Icons.sync_problem,color:colors.onErrorContainer),
         const SizedBox(width:10),
         Expanded(child:Text(offline?t('You’re offline. Live updates paused.','इंटरनेट बंद है। लाइव अपडेट रुके हैं।'):
           missing?t('Connecting to bus service… Saved routes available.','बस सेवा से जुड़ रहे हैं। सेव किए रूट देख सकते हैं।'):
           t('GPS update failed. Positions may be old.','GPS अपडेट नहीं हुआ। बसों की जगह पुरानी हो सकती है।'),
           style:TextStyle(color:colors.onErrorContainer))),
         if(!offline)TextButton(onPressed:checking?null:_retryLive,
           child:Text(checking?t('Checking…','जाँच जारी'):t('Retry','फिर से')))
       ]))));
 }
 Future<void> _cost()async{
   if(_fareOpen)return;
   _fareOpen=true;
   try { await _openCalculator(); } finally { _fareOpen=false; }
 }
 Future<void> _openCalculator()async{
   if(lines.isEmpty){await _showRouteLoad(context.tr('Loading routes…','रूट लोड हो रहे हैं…'));}
   if(!mounted)return;
   if(lines.isEmpty){_toast(context.tr('No routes available yet. Try again.','रूट नहीं मिले। फिर कोशिश करें।'));return;}
   await showFares(context,lines,locationLabel);
 }
 int get tab=>!simple?1:planning?0:2;
 bool planning=false;
 Bus? tripMarker;
 final detailTick=ValueNotifier(0);
 final ScrollController nearbyScroll=ScrollController();
 void _subpage(bool plan){
   if(planning==plan)return;
   setState(()=>planning=plan);
   unawaited(_tactile());
   unawaited(_analytics('page_view',{'screen':plan?'trip':'map'}));
 }
 void onMap(VoidCallback action){
   if(planning)setState(()=>planning=false);
   WidgetsBinding.instance.addPostFrameCallback((_){
     if(!mounted)return;
     if(nearbyScroll.hasClients)nearbyScroll.jumpTo(0);
     WidgetsBinding.instance.addPostFrameCallback((_){
       if(!mounted||mapKey.currentContext==null)return;
       Scrollable.ensureVisible(mapKey.currentContext!,alignment:.32,duration:motionTime(context));
       action();
     });
     WidgetsBinding.instance.scheduleFrame();
   });
 }
 void overlay(String id){
   final route=routeData.where((r)=>r['id']==id).firstOrNull;
   if(route==null)return;
   final paths=List<List<LatLng>>.from(route['paths']);
   setState((){selectedRouteId=id;showRoutes=true;stops=true;});
   onMap(()=>map.fitCamera(CameraFit.coordinates(coordinates:paths.expand((p)=>p).toList(),padding:const EdgeInsets.all(45))));
 }
 void trackTrip(Bus bus)=>_follow(bus,entry:'planner');
 void details(Bus bus){
  final id=bus['bus_id'];
  final duration=motionTime(context);
  Navigator.push(context,PageRouteBuilder<void>(transitionDuration:duration,reverseTransitionDuration:duration,
   transitionsBuilder:(_,a,__,child)=>FadeTransition(opacity:a,child:child),
   pageBuilder:(ctx,_,__)=>Scaffold(appBar:AppBar(title:Hero(tag:'bus-$id',child:BusNumber(id))),
    body:ValueListenableBuilder(valueListenable:detailTick,builder:(_,tick,child)=>ListView(padding:const EdgeInsets.all(14),
     children:[_card(_find(id)??{...bus,'is_stale':true})])))));
 }
 Widget nearby(){
  return RefreshIndicator.noSpinner(onRefresh:_load,child:ListView(controller:nearbyScroll,key:const PageStorageKey('nearby'),
   physics:const AlwaysScrollableScrollPhysics(),padding:const EdgeInsets.fromLTRB(16,8,16,30),children:[
   NearbyBoard(openFleet:_openFleet,openRoutes:_openRoutes,count:buses.length,radius:lastSearchRadius,checked:refreshed!=null,event:widget.event,effects:widget.frost,onToggle:()=>widget.toggleFrost?.call()),
   for(final slot in widget.slots)Card(child:ListTile(title:Text(slot.kind=='sponsor'?'Sponsored · ${slot.title}':slot.title),subtitle:Text(slot.body),onTap:slot.path.isEmpty?null:()=>_openWebsitePage(slot.path))),
   const SizedBox(height:14),RouteReveal(milliseconds:420,child:_searchCard()),
   const SizedBox(height:12),
   if(tab==1)RouteReveal(milliseconds:460,child:_mapCard()),
   const SizedBox(height:12),_locationCard(),const SizedBox(height:14),
   _header(),
   if(_playPoints.isNotEmpty)_playbackControls(),
   if(error!=null)_error(),
   if(loading&&buses.isEmpty)TransitLoader(label:context.tr('Finding nearby buses…','आसपास की बसें खोज रहे हैं…')),
   if(!following&&!loading&&buses.isEmpty&&error==null)_empty(),
   for(final b in pin.ordered(buses))RouteReveal(key:ValueKey(b['bus_id']),child:_nearbyBus(b)),
   Text(context.tr('Estimated directions can change at turns. Independent project · GPS from MARGDARSHI · UPSRTC','मोड़ पर दिशा का अनुमान बदल सकता है। GPS · मार्गदर्शी · UPSRTC'),textAlign:TextAlign.center)
  ]));
 }
 String? expandedBus;
 Widget _nearbyBus(dynamic raw){
   final b=Bus.from(raw),id=b['bus_id'].toString();
   return NearbyCard(key:ValueKey(id),bus:b,following:following&&followed==id,saved:favs.contains(id),
     expanded:!simple&&expandedBus==id,toggle:simple?null:()=>setState(()=>expandedBus=expandedBus==id?null:id),
     save:()=>_fav(id),follow:()=>_follow(b),etaAction:()=>_eta(b),more:()=>details(b));
 }
 Widget _simple(){
   final t=context.tr;
   final colors=Theme.of(context).colorScheme;
   return Column(children:[
     Padding(padding:const EdgeInsets.fromLTRB(14,6,14,0),child:Container(
       padding:const EdgeInsets.all(4),decoration:BoxDecoration(color:colors.surfaceContainerHighest,borderRadius:BorderRadius.circular(16)),
       child:Row(children:[for(final plan in [false,true])Expanded(child:TextButton(
          key:ValueKey(plan?'planTrip':'nearbyMap'),
          style:TextButton.styleFrom(backgroundColor:planning==plan?colors.surface:Colors.transparent,
            foregroundColor:planning==plan?colors.primary:colors.onSurfaceVariant,
            shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(12)),minimumSize:const Size(0,48)),
          onPressed:()=>_subpage(plan),child:Text(plan?t('Plan trip','सफ़र की योजना'):t('Nearby','आसपास'),textAlign:TextAlign.center)))])
     )),
     Expanded(child:TweenAnimationBuilder<double>(
       key:ValueKey(planning),tween:Tween(begin:.86,end:1.0),
       duration:Duration(milliseconds:MediaQuery.disableAnimationsOf(context)?0:160),
       curve:Curves.easeOut,builder:(_,opacity,child)=>Opacity(opacity:opacity,child:child),
       child:planning?Commute(key:tripKey,report:(event,fields)=>unawaited(_analytics(event,fields)),lines:lines,saver:saver,saved:favs,save:_fav,track:trackTrip,overlay:overlay,
       active:!offline,offline:offline,compact:true):
       RefreshIndicator.noSpinner(onRefresh:()async{if(hasPlace)await _load();else await _location();},
       child:ListView(controller:nearbyScroll,key:const PageStorageKey('simpleMap'),physics:const AlwaysScrollableScrollPhysics(),
         padding:const EdgeInsets.fromLTRB(14,12,14,24),children:[
         FilledButton.icon(onPressed:locating?null:_location,icon:locating?const TransitLoader(label:"GPS",compact:true):const Icon(Icons.my_location),
           style:FilledButton.styleFrom(minimumSize:const Size(0,48),shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(13))),
           label:Text(locating?t('Finding your location…','लोकेशन ढूँढ रहे हैं…'):t('Use my location','मेरी लोकेशन इस्तेमाल करें'))),
         if(permissionBlocked)TextButton(onPressed:Geolocator.openAppSettings,child:Text(t('Open settings','सेटिंग्स खोलें'))),
         if(loading&&buses.isEmpty)TransitLoader(label:t('Finding nearby buses…','आसपास की बसें खोज रहे हैं…')),
         if(error!=null)_error(),
         const SizedBox(height:8),_searchCard(),const SizedBox(height:8),_mapCard(),
         if(hasPlace)...[const SizedBox(height:12),_header(),
           if(!following&&!loading&&buses.isEmpty&&error==null&&!offline&&refreshed!=null)_empty(),
           for(final b in pin.ordered(buses))_nearbyBus(b)]
       ]))))
   ]);
 }
 Widget _moreMenu(){
   final t=context.tr,colors=Theme.of(context).colorScheme;
   Widget row(IconData icon,String title,VoidCallback onTap,{Widget? end})=>InkWell(onTap:onTap,child:ConstrainedBox(
      constraints:const BoxConstraints(minHeight:52),child:Padding(padding:const EdgeInsets.symmetric(horizontal:16,vertical:5),
      child:Row(children:[Icon(icon,size:21,color:colors.primary),const SizedBox(width:14),
      Expanded(child:Text(title,style:TextStyle(fontSize:15,fontWeight:FontWeight.w600,color:colors.onSurface))),
      if(end!=null)end]))));
   return MenuAnchor(alignmentOffset:const Offset(-4,5),
     style:MenuStyle(backgroundColor:WidgetStatePropertyAll(colors.surface),
       surfaceTintColor:const WidgetStatePropertyAll(Colors.transparent),
       elevation:const WidgetStatePropertyAll(6),padding:const WidgetStatePropertyAll(EdgeInsets.symmetric(vertical:6)),
       shape:WidgetStatePropertyAll(RoundedRectangleBorder(borderRadius:BorderRadius.circular(20),side:BorderSide(color:colors.outlineVariant)))),
     builder:(c,menu,_)=>IconButton(tooltip:t('Menu','मेन्यू'),icon:const Icon(Icons.more_vert),onPressed:()=>menu.isOpen?menu.close():menu.open()),
     menuChildren:[Builder(builder:(c){
       void select(VoidCallback action){MenuController.maybeOf(c)?.close();action();}
       Future<void> change()async{
         try{await widget.toggle();}catch(_){if(mounted)_toast(t('Could not save theme','थीम सेव नहीं हुई'));}
       }
       return SizedBox(width:math.min(267.0,MediaQuery.sizeOf(c).width-32),child:Column(mainAxisSize:MainAxisSize.min,children:[
         row(Icons.alt_route_rounded,t('Routes & stops','रूट और स्टॉप'),()=>select(_openRoutes)),
         row(Icons.star_border_rounded,t('Favourites','पसंदीदा'),()=>select(_openFavourites)),
         row(Icons.currency_rupee_rounded,t('Travel cost','सफ़र का खर्च'),()=>select(_cost)),
         Divider(indent:16,endIndent:16,height:9,color:colors.outlineVariant),
         row(Icons.dark_mode_outlined,t('Dark mode','डार्क मोड'),change,end:Switch(key:const ValueKey('darkSwitch'),
           value:Theme.of(c).brightness==Brightness.dark,onChanged:(_)=>change())),
         row(Icons.settings_outlined,t('Settings','सेटिंग्स'),()=>select(_settings))
       ]));
     })]);
 }
 @override Widget build(BuildContext context){
   if(maintenanceMode)return _maintenancePage();
   final t=context.tr;
   return ModeWipe(key:modeWipe,child:Scaffold(appBar:AppBar(leading:Padding(padding:const EdgeInsets.fromLTRB(14,8,0,8),child:Image.asset('assets/brand.png',fit:BoxFit.contain)),
     titleSpacing:10,title:FittedBox(fit:BoxFit.scaleDown,child:Text(t('Noida Bus Tracker','नोएडा बस ट्रैकर'),style:const TextStyle(fontSize:18,fontWeight:FontWeight.w800))),
     actions:[TextButton(onPressed:widget.language,child:Text(t('हिन्दी','English'))),_moreMenu()]),
     body:Column(children:[_notice(),if(following)_pinnedBar(),Expanded(child:simple?_simple():SeasonalViewport(event:widget.event,enabled:widget.frost,child:nearby()))]),
     bottomNavigationBar:MediaQuery.viewInsetsOf(context).bottom>0?null:_modeBar()));
 }
 SeasonalEvent? get _activeDecor => widget.frost?widget.event:null;
 BorderSide _seasonBorder(BuildContext context)=>BorderSide(color:_activeDecor==null?Colors.transparent:Color.alphaBlend(_activeDecor!.color.withValues(alpha:.65),Theme.of(context).colorScheme.surface),width:1.5);

 Widget _locationCard() {
  return Card(
    elevation: 0,
    margin: EdgeInsets.zero,
    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24),side:_seasonBorder(context)),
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
                  color: _activeDecor==null?const Color(0xffc5f5dd):Theme.of(context).colorScheme.primaryContainer,
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Icon(Icons.my_location_rounded, color: _activeDecor==null?const Color(0xff005947):Theme.of(context).colorScheme.onPrimaryContainer),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  context.tr('Find buses near you','आसपास की बसें खोजें'),
                  style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800),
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
                    locationLabel=='Use your current location'?context.tr(locationLabel,'अपनी लोकेशन इस्तेमाल करें'):locationLabel,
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
              style:_activeDecor==null?null:FilledButton.styleFrom(backgroundColor:Theme.of(context).colorScheme.primary,foregroundColor:Theme.of(context).colorScheme.onPrimary),
              onPressed: locating ? null : _location,
              icon: locating
                  ? const TransitLoader(label: 'Finding your location', compact: true)
                  : const Icon(Icons.my_location_rounded),
              label: Text(locating ? context.tr('Finding your location…','लोकेशन खोज रहे हैं…') : context.tr('Use my location','मेरी लोकेशन इस्तेमाल करें')),
            ),
          ),
          CheckboxListTile(
            contentPadding: EdgeInsets.zero,
            dense: true,
            controlAffinity: ListTileControlAffinity.leading,
            value: shareGpsArea,
            title: Text(context.tr('Share broad GPS area for bus coverage (optional)','बस कवरेज के लिए अनुमानित इलाका साझा करें (वैकल्पिक)'), style: const TextStyle(fontSize: 12)),
            subtitle: Text(context.tr('About 5 km, only when you use current location.','लगभग 5 किमी का क्षेत्र, केवल लोकेशन इस्तेमाल करते समय।'), style: const TextStyle(fontSize: 11)),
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
                  label: Text(context.tr('Open app settings','ऐप सेटिंग्स खोलें')),
                ),
              ),
            ),
          const SizedBox(height: 10),
          Row(
            children: [
              const Icon(Icons.radar_rounded, size: 18),
              const SizedBox(width: 7),
              Expanded(child:Text(context.tr('Search radius','खोज का दायरा'),style:const TextStyle(fontWeight:FontWeight.w600))),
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

 Widget _searchCard(){return Card(elevation:0,shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(20)),child:Column(children:[Padding(padding:const EdgeInsets.fromLTRB(15,5,8,5),child:Row(children:[const Icon(Icons.search_rounded),const SizedBox(width:8),Expanded(child:TextField(controller:search,onChanged:_search,decoration:InputDecoration(hintText:context.tr('Search stops, sectors or local places…','स्टॉप, सेक्टर या जगह खोजें…'),border:InputBorder.none))),if(search.text.isNotEmpty)IconButton(onPressed:(){_cancelPlaceSearch();search.clear();setState(()=>suggestions=[]);},icon:const Icon(Icons.close))])),AnimatedSize(duration: motionTime(context, 200), alignment: Alignment.topCenter, child: Column(children: [...suggestions.map((x)=>ListTile(leading:const Icon(Icons.place_outlined),title:Text(x['name'].toString()),subtitle:(x['score'] is num && x['score']>=1)?Text(context.tr('Closest match · Local place','सबसे नज़दीकी जगह')):x['kind']=='stop'?Text(context.tr('Mapped stop','बस स्टॉप')):null,onTap:()=>_pick(x))), if(placeSearching) ListTile(leading:const TransitLoader(label:'Loading',compact:true),title:Text(context.tr('Searching nearby places…','आसपास खोज रहे हैं…'))), if(!placeSearching && placeSearchFailure!=null) ListTile(title:Text(context.hindi?'ऑनलाइन खोज उपलब्ध नहीं है। सेव की हुई जगहें देखें।':placeSearchFailure!),trailing:TextButton(onPressed:()=>_search(search.text),child:Text(context.tr('Retry','फिर से')))), if(!placeSearching && placeSearchFailure==null && suggestions.isEmpty && _normalizePlace(search.text).length>=2) ListTile(title:Text(context.tr('No matching places','जगह नहीं मिली')),subtitle:Text(context.tr('Try a nearby sector, mapped bus stop or a different spelling.','पास का सेक्टर या बस स्टॉप खोजें।'))) ])) ]));}
 Widget _mapCard() {
  final markers = <Marker>[];
  Widget animatedBuses(double t) {
    final busMarkers=<Marker>[];
  for (final bus in buses) {
    final lat = double.tryParse(bus['latitude'].toString());
    final lon = double.tryParse(bus['longitude'].toString());

    if (lat == null || lon == null) continue;

    final id = bus['bus_id'].toString();
    final isSelected = id == followed || id == selected;

    final end=LatLng(lat,lon);
    final old=previousFixes[id];
    final age=gpsAge(bus)??999;
    final stale=error!=null || age>=120 || !live(bus) || bus['vehicle_status']=='no_signal';
    final stationary=bus['vehicle_status']=='stationary'||bus['movement_status']=='stationary';
    final interpolate=!stale && !stationary && old!=null && const Distance()(old,end)<1000;
    final point=interpolate ? LatLng(old.latitude+(lat-old.latitude)*t,old.longitude+(lon-old.longitude)*t) : end;
    final packet=double.tryParse("${bus['gps_heading'] ?? bus['heading']}");
    final bearing=packet!=null && packet.isFinite && packet>=0 && packet<=360 ? packet :
      interpolate && const Distance()(old,end)>5 ? const Distance().bearing(old,end) : null;
    busMarkers.add(
      Marker(
        point: point,
        width: 78, height: 78, rotate: true,
        child: GestureDetector(
          key:ValueKey('marker-$id'),onTap: () => _follow(bus,entry:'map'),
          child: CoachView(selected: isSelected,upper:vehicleType(id)=='double',
            bearing: bearing??58,hasDirection:bearing!=null,
            status: stale ? 'Last known' : stationary ? 'Stationary' : 'Fresh GPS'),
        ),
      ),
    );
  }

    return MarkerLayer(markers:busMarkers);
  }
  final active = selected==null||following?null:_find(selected!);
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

  if(tripMarker!=null&&live(tripMarker!)&&_find(tripMarker!['bus_id'])==null)markers.add(Marker(point:coords(tripMarker!)!,child:const Icon(Icons.directions_bus)));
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
      borderRadius: BorderRadius.circular(24),side:_seasonBorder(context),
    ),
    clipBehavior: Clip.antiAlias,
    child: Column(
      children: [
        if(!simple)Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 6, 7),
          child: Row(
            children: [
              Expanded(
                child: Text(
                  context.tr('Map','मैप'),
                  style: const TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              Tooltip(
                message: showRoutes ? context.tr('Hide routes','रूट छिपाएँ') : context.tr('Show routes','रूट दिखाएँ'),
                child: IconButton(
                  onPressed: () {
                    if (routeData.isEmpty) unawaited(_loadRoutes());
                    setState(() { showRoutes = !showRoutes; selectedRouteId = null; });
                  },
                  icon: AnimatedSwitcher(duration: motionTime(context), child: Icon(showRoutes ? Icons.alt_route : Icons.route_outlined, key: ValueKey(showRoutes))),
                ),
              ),
              Tooltip(
                message: stops ? context.tr('Hide stops','स्टॉप छिपाएँ') : context.tr('Show stops','स्टॉप दिखाएँ'),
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
                message: context.tr('Use my location','मेरी लोकेशन लें'),
                child: IconButton(
                  onPressed: _location,
                  style:_activeDecor==null?null:IconButton.styleFrom(backgroundColor:Theme.of(context).colorScheme.primaryContainer,foregroundColor:Theme.of(context).colorScheme.onPrimaryContainer),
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
          height:simple?(MediaQuery.sizeOf(context).height*.34).clamp(200.0,330.0).toDouble():340,
          child: TransitMapView(map: FlutterMap(
            key:mapKey,mapController: map,
            options: MapOptions(
              initialCenter: location,
              initialZoom: 12.5,
              onTap: simple?(_,point)=>_set(point,context.tr("Map pin","मैप पिन"),true):_tap,
            ),
            children: [
              if(cfg.revision>0)TileLayer(
                urlTemplate:
                    cfg.url('tiles'),
                userAgentPackageName:
                    'com.noidabus.noida_bus_tracker',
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

 Widget _header(){final t=refreshed==null?context.tr('Waiting for a location','लोकेशन का इंतज़ार'):context.tr('Updated ','अपडेट ')+refreshed!.hour.toString().padLeft(2,'0')+':'+refreshed!.minute.toString().padLeft(2,'0')+context.tr(' · Adaptive refresh',' · अपने आप अपडेट');return Row(children:[Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[Text(context.tr('Nearby electric buses','आसपास की इलेक्ट्रिक बसें'),style:const TextStyle(fontSize:20,fontWeight:FontWeight.w800)),Text(t,style:const TextStyle(fontSize:12,color:Color(0xFF6B7280)))])),IconButton(tooltip:'Refresh bus GPS',onPressed:loading?null:_load,icon:loading&&buses.isNotEmpty?const TransitLoader(label:'Loading',compact:true):const Icon(Icons.refresh))]);}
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
  final fixAge=gpsAge(b)??parseGpsAge(b['gps_age_seconds'])??parseGpsAge(b['fix_age_seconds']);
  final gpsFreshness=(b['gps_freshness']??'').toString().toLowerCase();
  final stale=!live(b)||b['data_stale']==true||b['is_stale']==true||gpsFreshness=='stale'||gpsFreshness=='unknown'||(fixAge!=null&&fixAge>120);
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
        color:isSelected?Theme.of(context).colorScheme.primary:_activeDecor!=null?_seasonBorder(context).color:Theme.of(context).dividerColor,
        width:isSelected?2:1.2,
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
                  child:Stack(children:[Positioned.fill(child:CustomPaint(painter:BusCardArt(stale?'Last known':status=='stationary'?'Stationary':'Fresh GPS',upper:vehicleType(id)=='double'))),if(_activeDecor!=null)Positioned(top:1,right:1,child:Icon(_activeDecor!.effect=='snow'?Icons.ac_unit:Icons.auto_awesome,size:13,color:Theme.of(context).colorScheme.primary))]),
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
                            Flexible(child:Container(
                              padding:const EdgeInsets.symmetric(horizontal:8,vertical:4),
                              decoration:BoxDecoration(
                                color:const Color(0xFF111827),
                                borderRadius:BorderRadius.circular(7),
                              ),
                              child:Text(
                                context.tr('Likely route · $route','संभावित रूट · $route'),
                                style:const TextStyle(
                                  color:Colors.white,
                                  fontSize:10,
                                  fontWeight:FontWeight.w800,
                                ),
                              ),
                            )),
                          ],
                        ],
                      ),
                      const SizedBox(height:4),
                      Wrap(
                        spacing:10,
                        runSpacing:3,
                        children:[
                          if(vehicleType(id)!='unknown') Text(vehicleType(id)=='double'?context.tr('Double-decker','डबल डेकर'):context.tr('Normal','सामान्य'),style:TextStyle(fontSize:12,fontWeight:FontWeight.w800,color:Theme.of(context).colorScheme.primary)),
                          if(dist!=null)Text(
                            dist.toStringAsFixed(2)+' km',
                            style:const TextStyle(fontSize:12,color:Color(0xFF6B7280)),
                          ),
                          if(stale&&coords(b)!=null)Text('${coords(b)!.latitude.toStringAsFixed(4)}, ${coords(b)!.longitude.toStringAsFixed(4)}',style:const TextStyle(fontSize:12)),
                          if(speed!=null&&!stale)Text(
                            speed.toStringAsFixed(0)+' km/h',
                            style:const TextStyle(fontSize:12,color:Color(0xFF6B7280)),
                          ),
                          Text(
                            stale
                                ? context.tr('Last known GPS','पिछली लोकेशन')
                                : isMoving
                                    ? context.tr('Live GPS','लाइव GPS')
                                    : status=='stationary'
                                        ? context.tr('Stationary','रुकी है')
                                        : context.tr('Not moving','नहीं चल रही'),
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
                          ? context.tr('Moving towards ','दिशा · ')+((dir is String&&dir.isNotEmpty)?dir:'destination')
                          : status=='stationary'
                              ? context.tr('Stationary','रुकी है')
                              : context.tr('Not moving','नहीं चल रही'),
                      style:const TextStyle(fontWeight:FontWeight.w700),
                    ),
                  ),
                ],
              ),
            ),
            if ((lastStop != null && lastStop.isNotEmpty) || (nextStop != null && nextStop.isNotEmpty) || destination.isNotEmpty || etaLabel.isNotEmpty || positionConfidence.isNotEmpty || nearbyPlace.isNotEmpty || fixAge != null)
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
                      Text(context.tr('Previous route location · $lastStop','पिछला स्टॉप · $lastStop'), style: const TextStyle(fontSize: 12)),
                    if (nextStop != null && nextStop.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text(context.tr('Upcoming route location · $nextStop','अगला स्टॉप · $nextStop'), style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                      ),
                    if (destination.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text(context.tr('Likely destination · $destination','संभावित गंतव्य · $destination'), style: const TextStyle(fontSize: 12)),
                      ),
                    if (nearbyPlace.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text(nearbyPlace, style: const TextStyle(fontSize: 12)),
                      ),
                    if (fixAge != null)
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text(
                          '${stale ? 'GPS delayed · last updated' : 'GPS last updated'} ${formatGpsAge(fixAge)}',
                          style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700,
                            color: gpsAgeColor(fixAge, Theme.of(context).brightness)),
                        ),
                      ),
                    if (positionConfidence.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text(context.tr('Position confidence · $positionConfidence','लोकेशन का भरोसा · $positionConfidence'), style: const TextStyle(fontSize: 11, color: Color(0xFF6B7280))),
                      ),
                    if (!stale && etaMin != null && etaMax != null && etaMax >= etaMin && b['eta_status'] == 'estimated')
                      Padding(
                        padding: const EdgeInsets.only(top: 5),
                        child: Text(context.tr('ETA range · $etaMin–$etaMax min','आने का अनुमान · $etaMin–$etaMax मिनट'), style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                      ),
                    if (!stale && b['forecast_3m_available']==true && forecast is Map && forecast['latitude'] is num && forecast['longitude'] is num)
                      Padding(padding: const EdgeInsets.only(top:5), child: Text('Estimated 3-min position · ${(forecast['latitude'] as num).toStringAsFixed(5)}, ${(forecast['longitude'] as num).toStringAsFixed(5)}', style: const TextStyle(fontSize:12))),
                    if (isSelected) ...[const SizedBox(height:9), SpeedHistoryChart(samples:b['speed_history'],serverTime:b['history_server_time'],currentSpeed:b['speed'],currentValid:b['speed_valid']!=false && b['vehicle_status']!='no_signal')] else Text('Speed history · $speedFixCount GPS fixes in last 30 min', style: const TextStyle(fontSize:12)),
                    if (!stale && etaLabel.isNotEmpty)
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
                color:Theme.of(context).colorScheme.surfaceContainerHighest.withValues(alpha:.55),
                borderRadius:BorderRadius.circular(13),
              ),
              child:Row(
                children:[
                  const Icon(Icons.route_rounded,size:18,color:Color(0xff005947)),
                  const SizedBox(width:8),
                  Expanded(
                    child:Text(
                      context.tr('Moved ${moved.toStringAsFixed(2)} km in the last 5 min','पिछले 5 मिनट में ${moved.toStringAsFixed(2)} किमी चली'),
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
                _chip(followed==id&&following?context.tr('Following','ट्रैक हो रही है'):context.tr('Track bus','बस देखें'),Icons.center_focus_strong,()=>_follow(b)),
                _chip(context.tr('Share','साझा करें'),Icons.share_outlined,()=>_share(b)),
                PopupMenuButton<String>(
                  tooltip:'More bus actions',
                  onSelected:(value){
                    if(value=='eta')_eta(b);
                    if(value=='trail')_trail(b);
                    if(value=='play')_play(b);
                    if(value=='report')_report(b);
                  },
                  itemBuilder:(context)=>[
                    PopupMenuItem(value:'eta',child:Text('ETA')),
                    PopupMenuItem(value:'trail',child:Text(context.tr('View trail','पिछला रास्ता'))),
                    PopupMenuItem(value:'play',child:Text(context.tr('Playback','दोबारा देखें'))),
                    PopupMenuItem(value:'report',child:Text(context.tr('Report issue','समस्या बताएँ'))),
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
              context.hindi?(permissionBlocked?'सेटिंग्स में लोकेशन की अनुमति दें।':locationLabel=='Location services are off'?'GPS चालू करके फिर कोशिश करें।':!hasPlace?'लोकेशन नहीं मिली। GPS और अनुमति जाँचें या जगह खोजें।':buses.isEmpty?'बसों की जानकारी नहीं मिली। फिर कोशिश करें।':'अपडेट नहीं हुआ। पिछली लोकेशन दिखाई जा रही है।'):error ?? 'Unable to refresh bus data.',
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
            refreshed==null?context.tr('Choose a search location','जगह चुनें'):context.tr('No buses found nearby','आसपास कोई बस नहीं मिली'),
            style: TextStyle(
              fontWeight: FontWeight.w800,
            ),
          ),
          SizedBox(height: 5),
          Text(
            refreshed==null?context.tr('Use your location or search for a landmark.','अपनी लोकेशन इस्तेमाल करें या जगह खोजें।'):context.tr('Try increasing the radius or choosing another location.','दायरा बढ़ाएँ या दूसरी जगह चुनें।'),
            textAlign: TextAlign.center,
            style: TextStyle(
              color: Color(0xFF6B7280),
              fontSize: 13,
            ),
          ),
        ],
      ),
    ),
  );
}

}