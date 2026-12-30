import 'transit_loader.dart';
import 'coach_view.dart';
import 'package:latlong2/latlong.dart' show LatLng;
import 'package:flutter_map/flutter_map.dart';
import 'rider_reports.dart';
import 'watch.dart';
import 'verified.dart';
import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'secure_http.dart' as http;
import 'journey.dart';
import 'mobile_config.dart';
import 'route_catalogue.dart';
import 'transit_ui.dart';

extension LocalText on BuildContext {
  bool get hindi => Localizations.localeOf(this).languageCode == 'hi';
  String tr(String en, String hi) => hindi ? hi : en;
}

int? estimatedFare(Line line,String from,String to){
  if(!line.serves(from,to))return null;
  final km=line.stops[line.names.indexOf(to)]-line.stops[line.names.indexOf(from)];
  if(!km.isFinite || km<=0)return null;
  final policy=cfg.data['fareEstimate'];
  if(policy is Map){
    final bands=policy['bands'];
    final fixed=policy['fixed'];
    bool amount(dynamic v)=>v is int&&v>0&&v<=500;
    if(fixed is List){
      for(final row in fixed.whereType<Map>()){
        if(row['route']==line.id && amount(row['inr']) &&
          ((row['from']==from&&row['to']==to)||(row['from']==to&&row['to']==from)))return row['inr'] as int;
      }
    }
    if(bands is List){
      for(final band in bands.whereType<Map>()){
        final max=number(band['upToKm']);
        if(max!=null&&km<=max&&amount(band['inr']))return band['inr'] as int;
      }
    }
  }
  if(line.id=='Expressway' && [from,to].any((n)=>n.contains('Botanical Garden')) &&
      [from,to].any((n)=>n.contains('Pari Chowk')))return 30;
  return km<12.5?20:km<=20?30:50;
}

class FareSummary extends StatelessWidget {
  const FareSummary(this.lines,this.from,this.to,{super.key});
  final List<Line> lines;
  final String from,to;
  @override
  Widget build(BuildContext context){
    final t=context.tr;
    final colors=Theme.of(context).colorScheme;
    final now=DateTime.now();
    final options=<({String route,double km,int amount})>[];
    for(final line in lines){
      if(!line.serves(from,to))continue;
      final amount=fare(line.id,from,to,now)??estimatedFare(line,from,to);
      if(amount==null)continue;
      final km=line.stops[line.names.indexOf(to)]-line.stops[line.names.indexOf(from)];
      options.add((route:line.id,km:km,amount:amount));
    }
    options.sort((a,b)=>a.km.compareTo(b.km));
    if(options.isEmpty)return Text(t('No direct route found for these stops.','इन स्टॉप के बीच सीधा रूट नहीं मिला।'));
    return Card(elevation:0,color:colors.secondaryContainer,margin:const EdgeInsets.symmetric(vertical:12),
      child:Padding(padding:const EdgeInsets.all(14),child:DefaultTextStyle.merge(style:TextStyle(color:colors.onSecondaryContainer),child:Column(
        crossAxisAlignment:CrossAxisAlignment.start,children:[
        Text(t('Estimated fare','अनुमानित किराया'),style:const TextStyle(fontWeight:FontWeight.w800,fontSize:17)),
        for(final o in options)Padding(padding:const EdgeInsets.symmetric(vertical:6),child:Row(children:[
          Expanded(child:Text('${o.route} · ${o.km.toStringAsFixed(1)} ${t("km","किमी")}')),
          Text('₹${o.amount}',style:const TextStyle(fontWeight:FontWeight.w900,fontSize:21)),
        ])),
        Text(t('Per person, one way. Actual fare may vary.','एक यात्री, एक तरफ़। असली किराया अलग हो सकता है।'),style:const TextStyle(fontSize:12)),
      ]))));
  }
}

Future<void> showFares(BuildContext context,List<Line> lines,String initial)async{
  final stops=lines.expand((l)=>l.names).toSet().toList()..sort();
  final t=context.tr;
  var from=stops.contains(platform(initial))?platform(initial):'';
  var to='';
  await showModalBottomSheet<void>(context:context,showDragHandle:true,isScrollControlled:true,useSafeArea:true,builder:(sheet)=>StatefulBuilder(
    builder:(c,update){
      Future<void> choose(bool origin)async{
        final selected=await showSearch<String?>(context:c,delegate:StopPicker(stops,t('Search stops','स्टॉप खोजें'),c.hindi));
        if(selected==null||!c.mounted)return;
        update((){
          if(origin){from=selected;if(from==to)to='';}
          else{to=selected;if(from==to)from='';}
        });
      }
      return SafeArea(child:SingleChildScrollView(padding:const EdgeInsets.fromLTRB(16,0,16,20),child:Column(mainAxisSize:MainAxisSize.min,children:[
        Text(t('Travel cost','सफ़र का खर्च'),style:Theme.of(c).textTheme.titleLarge),
        for(final origin in [true,false])ListTile(
          leading:Icon(origin?Icons.trip_origin:Icons.location_on_outlined),
          title:Text(origin?t('Board at','यहाँ से चढ़ें'):t('Get off at','यहाँ उतरें')),
          subtitle:Text((origin?from:to).isEmpty?t('Choose stop','स्टॉप चुनें'):(origin?from:to)),
          trailing:const Icon(Icons.chevron_right),onTap:()=>choose(origin)),
        if(from.isNotEmpty&&to.isNotEmpty)...[
          FareSummary(lines,from,to),
          TextButton.icon(onPressed:()=>update((){final old=from;from=to;to=old;}),icon:const Icon(Icons.swap_vert),label:Text(t('Reverse trip','वापसी का किराया')))
        ]
      ])));
    }));
}

class Commute extends StatefulWidget {
  final List<Line> lines;
  final bool saver, active, offline,compact;
  final Set<String> saved;
  final ValueChanged<String> save;
  final ValueChanged<Bus> track;
  final ValueChanged<String> overlay;
  final void Function(String,Map<String,Object>)? report;
  const Commute({
    this.report,
    super.key,
    required this.lines,
    required this.saved,
    required this.save,
    required this.track,
    required this.overlay,
    required this.active,
    this.offline=false,this.compact=false,
    required this.saver,
  });
  @override
  State<Commute> createState() => CommuteState();
}

class CommuteState extends State<Commute> with WidgetsBindingObserver {
  String from = '', to = '', home = '', office = '', watch = '';
  int? walking;
  bool starting = false;
  List<Arrival> results = [];
  Timer? timer;
  int generation = 0;
  bool busy = false, failed = false, paused = false, automatic = false;
  String weather = '';
  DateTime? weatherTime;
  List<Line> get direct =>
      widget.lines.where((l) => l.serves(from, to)).toList();
  List<String> get stops =>
      widget.lines.expand((l) => l.names).toSet().toList()..sort();
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    restore();
    syncWatch();
    config.addListener(_changed);
    loadWeather();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    timer?.cancel();
    config.removeListener(_changed);
    super.dispose();
  }

  @override
  void didUpdateWidget(Commute old) {
    super.didUpdateWidget(old);
    if (widget.lines != old.lines ||
        widget.active != old.active ||
        old.saver != widget.saver) {
      refresh();
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    paused = state != AppLifecycleState.resumed;
    if (paused) {
      timer?.cancel();
    } else {
      syncWatch();
      if (automatic) routine();
      refresh();
    }
  }

  Future<void> loadWeather() async {
    if (widget.compact||!cfg.enabled('weather') || widget.saver || !widget.active) return;
    if (weatherTime != null &&
        DateTime.now().difference(weatherTime!) < cfg.interval('weather'))
      return;
    weatherTime = DateTime.now();
    try {
      final r = await http
          .get(cfg.link('weather'))
          .timeout(const Duration(seconds: 5));
      final data = jsonDecode(r.body)['current'];
      final temp = number(data['temperature_2m']);
      if (mounted && temp != null && data['time'] is String)
        setState(
          () => weather =
              'Noida · ${temp.round()}°C · ${data["time"].split("T").last} IST · Open-Meteo',
        );
    } catch (_) {
      if (mounted) setState(() => weather = '');
    }
  }

  Future<void> restore() async {
    final p = await SharedPreferences.getInstance();
    if (!mounted) return;
    home = p.getString('homeStop') ?? '';
    office = p.getString('officeStop') ?? '';
    automatic = p.getBool('autoTrip') ?? false;
    if (automatic && home.isNotEmpty && office.isNotEmpty) {
      routine();
      return;
    }
    setState(() {
      from = p.getString('board') ?? '';
      walking = p.getInt('walk:$from');
      to = p.getString('alight') ?? '';
    });
    refresh();
  }

  void routine() {
    final hour = DateTime.now()
        .toUtc()
        .add(const Duration(hours: 5, minutes: 30))
        .hour;
    final back = hour >= 15;
    choose(back ? office : home, back ? home : office, auto: true);
  }

  Future<void> choose(String a, String b, {bool auto = false}) async {
    generation++;
    setState(() {
      submitted=false;choice=-1;
      from = a;
      to = b;
      automatic = auto;
      publishSnapshot(null);
      walking = null;
      results = [];
      busy = false;
      failed = false;
    });
    refresh();
    final p = await SharedPreferences.getInstance();
    if (mounted) setState(() => walking = p.getInt('walk:$a'));
    await p.setString('board', a);
    await p.setString('alight', b);
    await p.setBool('autoTrip', auto);
  }

  void _changed() {
    generation++;
    setState(() {
      busy = false;
      weatherTime = null;
      weather = '';
    });
    if (cfg.maintenanceAt(DateTime.now()) == null) refresh();
  }

  final audit=ArrivalAudit();
  void searchOutcome(String status,{int elapsed=0,int count=0}){
    widget.report?.call('trip_search',{'outcome':status,'matches':count,'latency_ms':elapsed,
      'routes':direct.map((l)=>l.id).toSet().take(12).join('|')});
  }
  void submit(){
    audit.reset();
    setState((){submitted=true;results=[];failed=false;choice=-1;});
    if(direct.isEmpty){searchOutcome('no_route');return;}
    if(widget.offline||!widget.active){searchOutcome('offline');return;}
    if(cfg.revision==0||cfg.maintenanceAt(DateTime.now())!=null){searchOutcome('unavailable');return;}
    refresh(search:true);
  }
  Future<void> refresh({bool search=false}) async {
    timer?.cancel();
    if(widget.compact&&!submitted)return;
    if (paused || !widget.active || cfg.maintenanceAt(DateTime.now()) != null)
      return;
    loadWeather();
    if (busy || direct.isEmpty || cfg.revision == 0) return;
    final clock=Stopwatch()..start();
    final ticket = ++generation;
    setState(() => busy = true);
    try {
      syncWatch();
      final next = await arrivals(direct, from, to);
      if (!mounted || ticket != generation) return;
      final count=next.where((a)=>a.remaining>=0&&live(a.bus)).length;
      if(search)searchOutcome(count==0?'no_bus':'matched',elapsed:clock.elapsedMilliseconds,count:count);
      for(final error in audit.observe(next,DateTime.now().millisecondsSinceEpoch~/1000)){
        widget.report?.call('arrival_error',{'absolute_seconds':error});
      }
      setState(() {
        failed = false;
        results = next;
        publishSnapshot(
          next
              .where((a) => a.confident && a.remaining > 0 && a.minutes != null)
              .firstOrNull,
        );
      });
    } catch (_) {
      if (mounted && ticket == generation) {
        if(search)searchOutcome("api_error",elapsed:clock.elapsedMilliseconds);
        setState(() => failed = true);
        publishSnapshot(null);
      }
    } finally {
      if (mounted && ticket == generation) {
        setState(() => busy = false);
        if (!paused && widget.active)
          timer = Timer(cfg.interval(widget.saver ? 'saver' : 'trip'), refresh);
      }
    }
  }

  void message(String text) {
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(text)));
  }

  Future<void> pick(bool origin) async {
    final chosen = await showSearch<String?>(
      context: context,
      delegate: StopPicker(
        stops,
        context.tr('Search stops', 'स्टॉप खोजें'),
        context.hindi,
      ),
    );
    if (!mounted || chosen == null) return;
    if (chosen == (origin ? to : from)) {
      message(context.tr('Choose different stops', 'अलग स्टॉप चुनें'));
      return;
    }
    choose(origin ? chosen : from, origin ? to : chosen);
  }

  Future<void> savePair() async {
    final p = await SharedPreferences.getInstance();
    if (!mounted) return;
    setState(() {
      home = from;
      office = to;
      automatic = true;
    });
    await p.setString('homeStop', home);
    await p.setString('officeStop', office);
    await p.setBool('autoTrip', true);
    if (mounted)
      message(
        context.tr(
          'Saved · automatic return after 3 pm IST',
          'सेव हुआ · दोपहर 3 बजे के बाद वापसी',
        ),
      );
  }

  Future<void> publishSnapshot(Arrival? a) async {
    if (!cfg.enabled('widget') || !mounted) return;
    final now = DateTime.now().toUtc().add(
      const Duration(hours: 5, minutes: 30),
    );
    final label = a?.minutes == null
        ? context.tr('Open for arrivals', 'समय देखने के लिए खोलें')
        : '${a!.bus["bus_id"]} · ~${now.add(Duration(minutes: a.minutes!)).toString().substring(11, 16)} IST';
    try {
      await const MethodChannel('noidabus/fleet').invokeMethod('widget', {
        'trip': '$from → $to',
        'status': label,
        'stamp': '${now.toString().substring(0, 16)} IST',
      });
    } catch (_) {}
  }

  Future<void> syncWatch() async {
    if (!cfg.enabled("alerts")) return;
    try {
      final value = await Watch.current();
      if (mounted)
        setState(
          () => watch = value == null
              ? ''
              : '${value["from"]} → ${value["to"]} · ${value["id"]}',
        );
    } catch (_) {}
  }

  Future<void> arm(String id, {bool alarm = false}) async {
    if (starting) return;
    if (direct.isEmpty) {
      message(context.tr('Choose a direct trip first', 'पहले सीधा रूट चुनें'));
      return;
    }
    if (!cfg.enabled('alerts')) {
      message(context.tr('Alerts unavailable', 'अलर्ट अनुपलब्ध'));
      return;
    }
    setState(()=>starting=true);
    try {
      final ok = await Watch.start(
        from,
        to,
        id,
        context.hindi,
        alarm,
        widget.saver,
      );
      if (!mounted) return;
      if (!ok) throw StateError('Permission or service unavailable');
      await syncWatch();
      if (mounted)
        message(
          alarm
              ? context.tr('One-stop reminder on', 'एक स्टॉप पहले अलर्ट चालू')
              : context.tr(
                  'Alert set · 5–10 min before arrival',
                  'अलर्ट चालू · आने से 5–10 मिनट पहले',
                ),
        );
    } catch (_) {
      if (mounted)
        message(
          context.tr(
            'Could not start. Check notifications.',
            'अलर्ट शुरू नहीं हुआ। नोटिफिकेशन देखें।',
          ),
        );
    } finally {
      if(mounted)setState(()=>starting=false);
    }
  }

  Widget departure(int? eta) {
    final t = context.tr;
    final remaining = leaveIn(eta, walking);
    return Wrap(
      spacing: 12,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        DropdownButton<int>(
          hint: Text(t('Walk to stop', 'स्टॉप तक पैदल')),
          value: walking,
          items: [
            for (int i = 0; i <= 60; i++)
              DropdownMenuItem(
                value: i,
                child: Text(t('$i min walk', '$i मिनट पैदल')),
              ),
          ],
          onChanged: (n) async {
            if (n == null) return;
            setState(() => walking = n);
            await (await SharedPreferences.getInstance()).setInt(
              'walk:$from',
              n,
            );
          },
        ),
        if (remaining != null)
          Text(
            remaining < 0
                ? t('May miss this bus', 'यह बस छूट सकती है')
                : remaining == 0
                ? t('Leave now', 'अभी निकलें')
                : t('Leave in ~$remaining min', '~$remaining मिनट में निकलें'),
            style: const TextStyle(fontWeight: FontWeight.bold),
          ),
      ],
    );
  }

 bool submitted=false;
 int choice=-1;
 Widget compactView(BuildContext context){
   final t=context.tr,colors=Theme.of(context).colorScheme;
   final options=direct;
   final counts=<String,int>{};
   if(!widget.offline&&!failed){
     for(final a in results.where((a)=>live(a.bus)&&a.remaining>=0)){
       counts.update(a.line.id,(v)=>v+1,ifAbsent:()=>1);
     }
   }
   final route=options.isEmpty?null:choice>=0&&choice<options.length?options[choice]:
     options.where((l)=>counts.containsKey(l.id)).firstOrNull??options.first;
   final current=results.where((a)=>live(a.bus)&&a.line.id==route?.id).toList();
   final visible=widget.offline||failed? <Arrival>[]:current;
   Widget field(bool origin){
     final value=origin?from:to;
     return Material(color:colors.surface,borderRadius:BorderRadius.circular(12),clipBehavior:Clip.antiAlias,child:InkWell(
       onTap:()=>pick(origin),child:Padding(padding:const EdgeInsets.symmetric(horizontal:12,vertical:14),child:Row(children:[
         Text(origin?t('A · From','A · से'):t('B · To','B · तक'),style:TextStyle(color:colors.primary,fontWeight:FontWeight.w600,fontSize:13)),
         const SizedBox(width:10),Expanded(child:Text(value.isEmpty?t('Choose stop','स्टॉप चुनें'):value,maxLines:2,overflow:TextOverflow.ellipsis,
           style:const TextStyle(fontSize:15,fontWeight:FontWeight.w600))),const Icon(Icons.keyboard_arrow_down,size:20)]))));
   }
   return ListView(padding:const EdgeInsets.fromLTRB(14,12,14,22),children:[
     Row(children:[Expanded(child:Column(children:[field(true),const SizedBox(height:8),field(false)])),const SizedBox(width:8),
       IconButton.filledTonal(onPressed:(){choose(to,from);},tooltip:t('Return journey','वापसी'),icon:const Icon(Icons.swap_vert_rounded))]),
     const SizedBox(height:10),
     FilledButton(onPressed:busy?null:(){
       if(from.isEmpty||to.isEmpty){pick(from.isEmpty);return;}
       submit();
     },style:FilledButton.styleFrom(minimumSize:const Size(0,48),shape:RoundedRectangleBorder(borderRadius:BorderRadius.circular(13))),
       child:busy&&results.isNotEmpty?TransitLoader(label:t('Refreshing','अपडेट हो रहा है'),compact:true):Text(busy?t('Finding buses…','बसें खोज रहे हैं…'):t('Find buses','बसें खोजें'))),
     if(starting)TransitLoader(label:t('Setting your alert…','अलर्ट सेट हो रहा है…')),
     if(busy&&results.isEmpty)TransitLoader(label:t('Finding buses…','बसें खोज रहे हैं…')),
     if(submitted&&route==null)Padding(padding:const EdgeInsets.all(12),child:Text(t('No direct route for these stops','इन स्टॉप के बीच सीधा रूट नहीं मिला'))),
     if(submitted&&route!=null)...[
       const SizedBox(height:8),
       if(options.length>1)Wrap(spacing:6,children:[for(final (i,l) in options.indexed)ChoiceChip(label:Text(counts.containsKey(l.id)?'${l.id} · ${counts[l.id]}':l.id),selected:route==l,onSelected:(_)=>setState(()=>choice=i))]),
       FareSummary([route],from,to),
       _TripMap(key:ValueKey('${route.id}/$from/$to/${visible.isNotEmpty}'),line:route,from:from,to:to,arrivals:visible,track:widget.track),
       const SizedBox(height:12),
       if(widget.offline||cfg.revision==0||failed)Text(widget.offline?t('Offline · saved route only','ऑफ़लाइन · सेव किया रूट'):t('Live GPS unavailable. Retrying…','लाइव GPS नहीं मिला। फिर कोशिश कर रहे हैं…'))
       else if(visible.isEmpty&&!busy)Text(t('No recent buses matched this direction. Checking again automatically.','अभी इस दिशा की बस नहीं मिली। हम फिर जाँचेंगे।')),
       for(final a in visible) ...[
         Padding(padding:const EdgeInsets.only(top:10),child:Text([
          if(a.remaining==0)t('At your stop','स्टॉप पर है') else if(a.remaining<0)t('Passed your stop','स्टॉप से निकल गई') else if(a.minutes!=null)t('About ${a.minutes} min','लगभग ${a.minutes} मिनट') else t('ETA unavailable','समय उपलब्ध नहीं'),
          if(!a.confident)t('Check destination','गंतव्य जाँचें')
         ].join(' · '),style:TextStyle(color:colors.primary,fontWeight:FontWeight.bold))),
         RideCard(key:ValueKey(a.bus['bus_id']),bus:a.bus,arrival:a,journey:(from,to),saved:widget.saved.contains(a.bus['bus_id']),
           save:()=>widget.save(a.bus['bus_id']),alert:()=>arm(a.bus['bus_id']),track:()=>widget.track(a.bus))
       ],
       if(watch.isNotEmpty)TextButton(onPressed:()async{await Watch.stop();await syncWatch();},child:Text(t('Stop alert','अलर्ट रोकें')))
     ]
   ]);
 }
  @override
  Widget build(BuildContext context) {
    final t = context.tr, colors = Theme.of(context).colorScheme;
    if(widget.compact)return compactView(context);
    Widget field(bool start, String value) => ListTile(
      contentPadding: EdgeInsets.zero,
      leading: Icon(
        start ? Icons.radio_button_checked : Icons.location_on_outlined,
        color: colors.primary,
      ),
      title: Text(
        start ? t('Board at', 'यहाँ से चढ़ें') : t('Get off at', 'यहाँ उतरें'),
        style: Theme.of(context).textTheme.labelLarge,
      ),
      subtitle: Text(
        value.isEmpty ? t('Choose stop', 'स्टॉप चुनें') : value,
        style: Theme.of(
          context,
        ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
      ),
      onTap: () => pick(start),
    );
    final next = results.where((a) => a.remaining > 0 && live(a.bus)).toList();
    final best = next
        .where((a) => a.confident && a.minutes != null)
        .firstOrNull;
    return RefreshIndicator.noSpinner(
      onRefresh: () async {
        if (cfg.revision == 0) await MobileConfig.refresh();
        if (mounted) await refresh();
      },
      child: ListView(
        key: const PageStorageKey('trip'),
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(16, 6, 16, 36),
        children: [
          Container(
            padding: const EdgeInsets.all(20),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(28),
              gradient: const LinearGradient(
                colors: [Color(0xff064044), Color(0xff006755)],
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Icon(Icons.bolt_rounded, color: Color(0xffa0f4c2)),
                    Expanded(
                      child: Text(
                        t('TRIP PLANNER', 'सफ़र की योजना'),
                        style: const TextStyle(
                          color: Color(0xffa0f4c2),
                          letterSpacing: 1.5,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Text(
                  t('Where are you going?', 'कहाँ जाना है?'),
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 26,
                    fontWeight: FontWeight.w800,
                    height: 1.2,
                  ),
                ),
                if (weather.isNotEmpty)
                  Text(weather, style: const TextStyle(color: Colors.white)),
                const SizedBox(height: 18),
                Material(
                  color: colors.surface,
                  borderRadius: BorderRadius.circular(20),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 6,
                    ),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            children: [
                              field(true, from),
                              const Divider(height: 1),
                              field(false, to),
                            ],
                          ),
                        ),
                        IconButton.filledTonal(
                          tooltip: t('Return journey', 'वापसी'),
                          onPressed: () => choose(to, from),
                          icon: const Icon(Icons.swap_vert),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
          Wrap(
            spacing: 8,
            children: [
              if (home.isNotEmpty) ...[
                ActionChip(
                  avatar: const Icon(Icons.home_outlined),
                  label: Text(t('Home', 'घर')),
                  onPressed: () => choose(office, home),
                ),
                ActionChip(
                  avatar: const Icon(Icons.work_outline),
                  label: Text(t('Office', 'ऑफिस')),
                  onPressed: () => choose(home, office),
                ),
                FilterChip(
                  label: Text(t('Auto return', 'अपने आप वापसी')),
                  selected: automatic,
                  onSelected: (v) => v ? routine() : choose(from, to),
                ),
              ],
              if (direct.isNotEmpty)
                ActionChip(
                  label: Text(t('Save as Home → Office', 'घर → ऑफिस सेव करें')),
                  onPressed: savePair,
                ),
            ],
          ),
          const SizedBox(height: 12),
          if (cfg.enabled('metro'))
            ExpansionTile(
              title: Text(t('Metro connections', 'मेट्रो कनेक्शन')),
              leading: const Icon(Icons.subway),
              children: [
                for (final stop in stops.where((s) => s.contains('Metro')))
                  ListTile(
                    title: Text(stop),
                    subtitle: Text(
                      widget.lines
                          .where((l) => l.names.contains(stop))
                          .map((l) => l.id)
                          .toSet()
                          .join(' · '),
                    ),
                    onTap: () => choose(from == stop ? '' : from, stop),
                  ),
              ],
            ),
          if (watch.isNotEmpty)
            ActionChip(
              label: Text(t('Stop alert · $watch', 'अलर्ट रोकें · $watch')),
              onPressed: () async {
                await Watch.stop();
                await syncWatch();
              },
            ),
          if (from.isEmpty || to.isEmpty)
            Text(
              t(
                'Choose two stops to find direct buses in your direction.',
                'सही दिशा की सीधी बस के लिए दोनों स्टॉप चुनें।',
              ),
            )
          else if (direct.isEmpty)
            Text(
              t(
                'No direct route in the saved network',
                'सेव किए गए नेटवर्क में सीधा रूट नहीं है',
              ),
            )
          else ...[
            if (widget.offline || failed || cfg.revision == 0)
              Text(
                t(
                  'Offline routes available. Live estimates paused.',
                  'लाइव अनुमान रुके हैं। सेव किए रूट उपलब्ध हैं।',
                ),
              ),
            FareSummary(direct,from,to),
            Text(
              t('Next direct buses', 'अगली सीधी बसें'),
              style: Theme.of(context).textTheme.titleLarge,
            ),
            departure(widget.offline || failed ? null : best?.minutes),
            if (cfg.enabled('alerts'))
              TextButton.icon(
                onPressed: () => arm(''),
                icon: const Icon(Icons.notifications_active_outlined),
                label: Text(
                  t('Alert me · 5–10 min before', '5–10 मिनट पहले अलर्ट'),
                ),
              ),
            if (!failed && cfg.enabled('alerts'))
              for (final a in results.where(
                (a) => a.remaining <= 0 && a.confident && live(a.bus),
              ))
                TextButton.icon(
                  icon: const Icon(Icons.alarm),
                  label: Text(
                    t(
                      'On ${a.bus["bus_id"]}? Remind me one stop early',
                      '${a.bus["bus_id"]} में हैं? एक स्टॉप पहले अलर्ट',
                    ),
                  ),
                  onPressed: () => arm(a.bus['bus_id'], alarm: true),
                ),
            if (!widget.offline && !failed && cfg.revision != 0) ...[
              if (next.isEmpty && busy)
              TransitLoader(label:context.tr('Finding buses…','बसें खोज रहे हैं…'))
            else if (next.isEmpty)
              Text(
                t(
                  'No approaching bus confirmed yet',
                  'अभी कोई आती हुई बस पक्की नहीं है',
                ),
              )
            else
              for (final a in next)
                RideCard(
                  key: ValueKey(a.bus['bus_id']),
                  bus: a.bus,
                  arrival: a,
                  journey: (from, to),
                  saved: widget.saved.contains(a.bus['bus_id']),
                  save: () => widget.save(a.bus['bus_id']),
                  alert: () => arm(a.bus['bus_id']),
                  track: () => widget.track(a.bus),
                ),
            ],
            for (final line in direct) ...[
              if (lastBus(line.id, from, to, DateTime.now()) case final last?)
                Text(
                  t('Last scheduled bus', 'आख़िरी निर्धारित बस') +
                      ' · ${line.id} · ${last.toString().substring(11, 16)} IST',
                ),
              ExpansionTile(
                key: PageStorageKey('${line.id}-$from-$to'),
                tilePadding: EdgeInsets.zero,
                title: Text(
                  '${line.id} · ${line.names.last}',
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                subtitle: Text(t('View stops and route', 'स्टॉप और रूट देखें')),
                children: [
                  for (final name in line.names.sublist(
                    line.names.indexOf(from),
                    line.names.indexOf(to) + 1,
                  ))
                    ListTile(
                      leading: Icon(
                        name.contains("Metro") ? Icons.subway : Icons.adjust,
                      ),
                      title: Text(name),
                    ),
                  TextButton.icon(
                    onPressed: () => widget.overlay(line.id),
                    icon: const Icon(Icons.map_outlined),
                    label: Text(t('View route', 'रूट देखें')),
                  ),
                ],
              ),
            ],
          ],
        ],
      ),
    );
  }
}

String stopQuery(String query){
    final aliases = {
      'परी चौक': 'pari chowk',
      'बॉटनिकल गार्डन': 'botanical garden',
      'बोटैनिकल गार्डन': 'botanical garden',
      'सेक्टर': 'sector',
      'कासना': 'kasna',
      'एडवांट': 'advant',
      'नोएडा': 'noida',
      'मेट्रो': 'metro',
      'सूरजपुर': 'surajpur',
      'जेवर': 'jewar',
      'एक मूर्ति': 'ek murti',
      'चार मूर्ति': 'chaar murti',
    };
    var term = query.toLowerCase().trim();
    aliases.forEach((k, v) => term = term.replaceAll(k, v));
    return term;
}
class StopPicker extends SearchDelegate<String?> {
  final List<String> stops;
  final bool hindi;
  StopPicker(this.stops, String label, this.hindi)
    : super(searchFieldLabel: label);
  @override
  List<Widget> buildActions(BuildContext context) => [
    if (cfg.enabled('voice'))
      IconButton(
        icon: const Icon(Icons.mic),
        tooltip: context.tr('Speak stop', 'स्टॉप बोलें'),
        onPressed: () async {
          try {
            final spoken = await const MethodChannel(
              'noidabus/fleet',
            ).invokeMethod<String>('voice', hindi ? 'hi-IN' : 'en-IN');
            if (context.mounted && spoken != null) query = spoken;
          } catch (_) {
            if (context.mounted)
              ScaffoldMessenger.of(context).showSnackBar(
                SnackBar(
                  content: Text(
                    context.tr('Voice unavailable', 'वॉइस उपलब्ध नहीं है'),
                  ),
                ),
              );
          }
        },
      ),
    IconButton(onPressed: () => query = '', icon: const Icon(Icons.clear)),
  ];
  @override
  Widget buildLeading(BuildContext context) =>
      BackButton(onPressed: () => close(context, null));
  @override
  Widget buildResults(BuildContext context) => buildSuggestions(context);
  @override
  Widget buildSuggestions(BuildContext context) {
    final term=stopQuery(query);
    final matches = stops.where((n) => n.toLowerCase().contains(term)).toList();
    return ListView.builder(
      itemCount: matches.length,
      itemBuilder: (_, i) => ListTile(
        leading: const Icon(Icons.place_outlined),
        title: Text(matches[i]),
        onTap: () => close(context, matches[i]),
      ),
    );
  }
}

class RideCard extends StatelessWidget {
  final Bus bus;
  final Arrival? arrival;
  final (String, String)? journey;
  final bool saved;
  final VoidCallback save, alert, track;
  final VoidCallback? details;
  final int index;
  const RideCard({
    super.key,
    required this.bus,
    this.arrival,
    this.journey,
    required this.saved,
    required this.save,
    required this.alert,
    required this.track,
    this.details,
    this.index = 0,
  });
  @override
  Widget build(BuildContext context) {
    final t = context.tr, c = Theme.of(context).colorScheme;
    final age = gpsAge(bus), fresh = live(bus), id = bus['bus_id'].toString();
    final type = vehicleType(id);
    final route = RouteCatalogue.busRoute(bus);
    final status = bus['movement_status'] ?? bus['vehicle_status'];
    final eta = !fresh
        ? null
        : arrival != null
        ? arrival!.minutes
        : bus['eta_status'] == 'estimated'
        ? int.tryParse("${bus['eta_minutes']}")
        : null;
    final distance = arrival?.remaining.abs() ?? number(bus['distance_km']);
    final stop = bus['likely_next_stop'];
    final moving = status == 'moving'
        ? t('Moving', 'चल रही है')
        : status == 'stationary'
        ? t('Stopped', 'रुकी है')
        : t('Motion unknown', 'गति अज्ञात');
    final ageLabel = age == null
        ? t('Time unknown', 'समय अज्ञात')
        : age < 60
        ? t('${age}s ago', '${age} सेकंड पहले')
        : t('${age ~/ 60} min ago', '${age ~/ 60} मिनट पहले');
    return Entrance(
      index: index,
      child: Card(
        clipBehavior: Clip.antiAlias,
        color: c.surface,
        elevation: 0,
        margin: const EdgeInsets.symmetric(vertical: 7),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(24),
          side: BorderSide(color: c.outlineVariant),
        ),
        child: InkWell(
          onTap: details,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    DecoratedBox(
                      decoration: BoxDecoration(
                        color: c.primaryContainer,
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 6,
                        ),
                        child: Text(
                          route == null
                              ? t('Route unknown', 'रूट अज्ञात')
                              : t(
                                  'Likely route · $route',
                                  'संभावित रूट · $route',
                                ),
                          style: TextStyle(
                            color: c.onPrimaryContainer,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      ),
                    ),
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        SignalDot(fresh),
                        const SizedBox(width: 6),
                        Flexible(
                          child: Text(
                            '${fresh ? t("Live", "लाइव") : t("Last known", "पुराना GPS")} · $ageLabel',
                            style: Theme.of(context).textTheme.labelMedium,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Wrap(
                  spacing: 16,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    if (details != null)
                      Hero(tag: 'bus-$id', child: BusNumber(id))
                    else
                      BusNumber(id),
                    AnimatedSwitcher(
                      duration: motionTime(context),
                      child: Text(
                        arrival?.remaining==0?t('Arrived','पहुँच गई'): (arrival?.remaining??1)<0?t('Passed','निकल गई'):eta == null
                            ? t('ETA —', 'समय —')
                            : t('~$eta min', '~$eta मिनट'),
                        key: ValueKey(eta),
                        style: TextStyle(
                          fontWeight: FontWeight.w900,
                          color: c.primary,
                          fontSize: 21,
                        ),
                      ),
                    ),
                  ],
                ),
                Wrap(
                  spacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Icon(
                      type == 'double'
                          ? Icons.layers
                          : type == 'normal'
                          ? Icons.directions_bus
                          : Icons.help_outline,
                      size: 18,
                    ),
                    Text(
                      type == 'double'
                          ? t('Double-decker', 'डबल डेकर')
                          : type == 'normal'
                          ? t('Normal', 'सामान्य')
                          : t('Type · Unknown', 'प्रकार · अज्ञात'),
                    ),
                  ],
                ),
                if (distance != null)
                  Text('${distance.toStringAsFixed(1)} km · $moving'),
                if (arrival != null)
                  Text(
                    t(
                      'Towards ${arrival!.line.names.last}',
                      '${arrival!.line.names.last} की ओर',
                    ),
                  ),
                const SizedBox(height: 6),
                Text(
                  t(
                    'Next stop · ${stop ?? "—"}',
                    'अगला स्टॉप · ${stop ?? "—"}',
                  ),
                  style: const TextStyle(fontWeight: FontWeight.w600),
                ),
                if (bus['possible_diversion'] == true && fresh)
                  Text(
                    t(
                      'Possible diversion · check with the driver',
                      'संभावित रूट बदलाव · चालक से पूछें',
                    ),
                  ),
                if (cfg.enabled('seats') || journey != null)
                  Wrap(
                    children: [
                      if (cfg.enabled('seats'))
                        TextButton.icon(
                          icon: const Icon(Icons.event_seat_outlined),
                          label: Text(t('Seat reports', 'सीट रिपोर्ट')),
                          onPressed: () => showModalBottomSheet(
                            context: context,
                            builder: (_) => RiderReports(id, context.hindi),
                          ),
                        ),
                      if (cfg.enabled('sharing') && journey != null)
                        TextButton.icon(
                          icon: const Icon(Icons.share),
                          label: Text(
                            t('Share live trip', 'लाइव सफ़र शेयर करें'),
                          ),
                          onPressed: () async {
                            final url = cfg.link('fleet.html', {'bus': id});
                            try {
                              await const MethodChannel(
                                'noidabus/fleet',
                              ).invokeMethod('family', {
                                'url': url.toString(),
                                'trip': '$id · ${journey!.$1} → ${journey!.$2}',
                              });
                            } catch (_) {
                              if (context.mounted)
                                ScaffoldMessenger.of(context).showSnackBar(
                                  SnackBar(
                                    content: Text(
                                      t('Unable to share', 'शेयर नहीं हुआ'),
                                    ),
                                  ),
                                );
                            }
                          },
                        ),
                    ],
                  ),
                const Divider(height: 20),
                Wrap(
                  spacing: 4,
                  children: [
                    TextButton.icon(
                      onPressed: save,
                      icon: Icon(saved ? Icons.star : Icons.star_border),
                      label: Text(
                        saved ? t('Saved', 'सेव है') : t('Save', 'सेव'),
                      ),
                    ),
                    TextButton.icon(
                      onPressed: alert,
                      icon: const Icon(Icons.notifications_outlined),
                      label: Text(t('Alert', 'अलर्ट')),
                    ),
                    FilledButton.tonalIcon(
                      onPressed: track,
                      icon: const Icon(Icons.gps_fixed),
                      label: Text(t('Track', 'ट्रैक')),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class BusNumber extends StatelessWidget {
  final String number;
  const BusNumber(this.number, {super.key});
  @override
  Widget build(BuildContext context) => Material(
    type: MaterialType.transparency,
    child: Text(
      number,
      style: Theme.of(
        context,
      ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
    ),
  );
}

class SignalDot extends StatefulWidget {
  final bool fresh;
  const SignalDot(this.fresh, {super.key});
  @override
  State<SignalDot> createState() => _SignalDotState();
}

class _SignalDotState extends State<SignalDot>
    with SingleTickerProviderStateMixin {
  late final AnimationController pulse = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1050),
    lowerBound: .4,
    upperBound: 1,
    value: 1,
  );
  @override
  void dispose() {
    pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (widget.fresh && !MediaQuery.disableAnimationsOf(context)) {
      if (!pulse.isAnimating) pulse.repeat(reverse: true);
    } else {
      pulse.stop();
      pulse.value = 1;
    }
    return FadeTransition(
      opacity: pulse,
      child: Icon(
        Icons.circle,
        size: 10,
        color: widget.fresh ? const Color(0xff00af79) : Colors.orange,
      ),
    );
  }
}

class Entrance extends StatelessWidget {
  final int index;
  final Widget child;
  const Entrance({super.key, required this.index, required this.child});
  @override
  Widget build(BuildContext context) {
    if (MediaQuery.disableAnimationsOf(context)) return child;
    final lag = index.clamp(0, 5) * 35;
    return TweenAnimationBuilder<double>(
      duration: Duration(milliseconds: 240 + lag),
      tween: Tween(begin: 0, end: 1),
      curve: Interval(lag / (240 + lag), 1, curve: Curves.easeOut),
      builder: (_, v, w) => Opacity(
        opacity: v,
        child: Transform.translate(offset: Offset(0, 12 * (1 - v)), child: w),
      ),
      child: child,
    );
  }
}

class _TripMap extends StatelessWidget{
 final Line line;
 final String from,to;
 final List<Arrival> arrivals;
 final ValueChanged<Bus> track;
 const _TripMap({required this.track,super.key,required this.line,required this.from,required this.to,required this.arrivals});
 @override Widget build(BuildContext context){
   final i=line.names.indexOf(from),j=line.names.indexOf(to);
   final path=[line.points[i],for(final (k,p) in line.path.indexed)if(line.lengths[k]>line.stops[i]&&line.lengths[k]<line.stops[j])p,line.points[j]];
   return ClipRRect(borderRadius:BorderRadius.circular(18),child:SizedBox(height:235,child:FlutterMap(
     options:MapOptions(initialCameraFit:CameraFit.coordinates(coordinates:[...path,...arrivals.map((a)=>coords(a.bus)).whereType<LatLng>()],padding:const EdgeInsets.all(40)),maxZoom:18),
     children:[
       if(cfg.revision>0)TileLayer(urlTemplate:cfg.url('tiles'),userAgentPackageName:'com.noidabus.noida_bus_tracker'),
       PolylineLayer(polylines:[Polyline(points:path,strokeWidth:5,color:const Color(0xff006b56))]),
       MarkerLayer(markers:[
         for(final start in [true,false])Marker(point:start?path.first:path.last,child:CircleAvatar(backgroundColor:start?const Color(0xff006b56):const Color(0xffa63711),child:Text(start?'A':'B',style:const TextStyle(color:Colors.white)))),
         for(final a in arrivals)if(coords(a.bus)!=null)Marker(point:coords(a.bus)!,width:64,height:64,rotate:true,
           alignment:a.remaining==0?Alignment.topCenter:Alignment.center,
           child:GestureDetector(onTap:()=>track(a.bus),child:CoachView(
             selected:false,upper:vehicleType(a.bus['bus_id'])=='double',
             bearing:validBearing(a.bus)??58,hasDirection:validBearing(a.bus)!=null,
             status:(number(a.bus['speed'])??0)<3?'Stationary':'Fresh GPS'))),
       ]),
       const Positioned(bottom:0,right:0,child:ColoredBox(color:Colors.white,child:Text('© OpenStreetMap contributors',style:TextStyle(color:Colors.black,fontSize:10))))
     ])));
 }
}
