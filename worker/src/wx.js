// АВТОМАТИЧНА КОПІЯ блоку WX з index.html — не редагувати тут. Оновити: node worker/sync.mjs
export const WX = (/*WX*/function(){
  /* високоточні моделі для Чернівців: ICON-EU 7 км (~5 днів), ECMWF IFS HRES 9 км (~15 днів), UKMO 10 км (~7 днів);
     GFS — запасна: береться на годину, лише коли з основних даних мають менше трьох */
  var MODELS=[["icon_eu","ICON-EU"],["ecmwf_ifs","ECMWF"],["ukmo_global_deterministic_10km","UKMO"]], SPARE=[["gfs_seamless","GFS"]];
  var ENS=["icon_seamless_eps","ecmwf_ifs025_ensemble"];
  var VARS=["temperature_2m","apparent_temperature","precipitation","rain","snowfall","weather_code","wind_speed_10m","wind_gusts_10m","precipitation_probability"];
  /* години таблиці; опади — від WET_MM за годину; ⚠️ — одна модель суха, інша ≥ BIG_MM; гра триває GAME_MIN хв;
     «слизько»: опади у вікні гри або за PRE_H год до неї й ≤ SLIP_T° на початок гри, або сніг за SNOW_H год і ≤ 0° */
  var H_FROM=15,H_TO=23,WET_MM=0.1,BIG_MM=1,GAME_MIN=90,MAYBE=50,PRE_H=6,SNOW_H=12,SLIP_T=1;
  var DAYS=["нд","пн","вт","ср","чт","пт","сб"];
  var CLOCK=["🕛","🕐","🕑","🕒","🕓","🕔","🕕","🕖","🕗","🕘","🕙","🕚"];
  var LEGEND="⚠️ — одна модель суха, інша дає ≥ 1 мм";
  function q(s){return "latitude="+encodeURIComponent(s.lat)+"&longitude="+encodeURIComponent(s.lon)+"&timezone=Europe%2FKyiv&forecast_days=10";}
  function url(s,base){
    return (base||"https://api.open-meteo.com")+"/v1/forecast?"+q(s)+"&models="+MODELS.concat(SPARE).map(function(m){return m[0];}).join(",")+
      "&hourly="+VARS.join(",")+"&wind_speed_unit=ms";
  }
  function ensUrl(s,base){return (base||"https://ensemble-api.open-meteo.com")+"/v1/ensemble?"+q(s)+"&models="+ENS.join(",")+"&hourly=precipitation";}
  function urls(s,o){o=o||{};return {det:url(s,o.det),ens:ensUrl(s,o.ens)};}
  function num(v){return typeof v==="number"&&isFinite(v)?v:null;}
  function nn(v){return v!=null;}
  function med(a){a=a.filter(nn).sort(function(x,y){return x-y;});return a.length?(a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2):null;}
  function max(a){a=a.filter(nn);return a.length?Math.max.apply(null,a):null;}
  function medCode(a){a=a.filter(nn).sort(function(x,y){return x-y;});return a.length?a[Math.floor(a.length/2)]:null;}
  function pad2(n){return ("0"+n).slice(-2);}
  function hm(m){return pad2(Math.floor(m/60)%24)+":"+pad2(m%60);}
  /* "YYYY-MM-DD" + година (може бути < 0 чи > 23) → ключ часу Open-Meteo "YYYY-MM-DDTHH:00" */
  function key(date,h){var d=new Date(Date.UTC(+date.slice(0,4),+date.slice(5,7)-1,+date.slice(8,10),h));return d.toISOString().slice(0,13)+":00";}
  /* частка членів ансамблю з опадами ≥ WET_MM (контрольний прогін — теж член); членів без даних не рахуємо */
  function ensPct(e,i){
    var n=0,w=0,k,v;
    for(k in e)if(e.hasOwnProperty(k)&&/^precipitation(_member\d+)?(_|$)/.test(k)&&e[k]){v=num(e[k][i]);if(v!=null){n++;if(v>=WET_MM)w++;}}
    return n?Math.round(w*100/n):null;
  }
  function icon(c){
    if(c==null)return "❔"; if(c===0)return "☀️"; if(c===1)return "🌤"; if(c===2)return "⛅"; if(c===3)return "☁️"; if(c===45||c===48)return "🌫";
    if(c>=51&&c<=57)return "🌦"; if((c>=61&&c<=67)||(c>=80&&c<=82))return "🌧"; if((c>=71&&c<=77)||c===85||c===86)return "🌨"; if(c>=95)return "⛈"; return "☁️";
  }
  /* іконка години узгоджена з опадами (медіана): мокро — дощ/сніг, навіть якщо код «без опадів»; сухо — без дощових іконок */
  function hourIcon(r){
    var c=r.code;
    if(r.kind==="snow")return c!=null&&c>=95?"⛈":"🌨";
    if(r.kind==="rain")return c!=null&&c>=95?"⛈":c!=null&&c>=51&&c<=57?"🌦":"🌧";
    return c!=null&&c>=51?"☁️":icon(c);
  }
  function hourRow(h,i,hour,eh,ei){
    var ms=[];
    function take(list){list.forEach(function(m){
      function v(k){var a=h[k+"_"+m[0]];return a?num(a[i]):null;}
      var t=v("temperature_2m"); if(t==null)return; /* модель без даних на цю годину пропускаємо */
      ms.push({name:m[1],t:t,app:v("apparent_temperature"),mm:v("precipitation"),snow:v("snowfall"),code:v("weather_code"),wind:v("wind_speed_10m"),gust:v("wind_gusts_10m"),pp:v("precipitation_probability")});
    });}
    take(MODELS); if(ms.length<3)take(SPARE);
    if(!ms.length)return null;
    function col(k){return ms.map(function(m){return m[k];});}
    var R=col("mm").filter(nn), ep=ei!=null?ensPct(eh,ei):null;
    var r={hour:hour,used:col("name"),t:med(col("t")),app:med(col("app")),mm:med(R),snow:med(col("snow")),code:medCode(col("code")),
      wind:med(col("wind")),gust:med(col("gust")),pp:ep!=null?ep:med(col("pp")),ens:ep!=null,
      warn:R.length>1&&Math.min.apply(null,R)<WET_MM&&Math.max.apply(null,R)>=BIG_MM};
    if(r.pp!=null)r.pp=Math.round(r.pp);
    r.wet=r.mm!=null&&r.mm>=WET_MM;
    r.kind=!r.wet?null:(r.snow!=null?r.snow>0:r.t<=0)?"snow":"rain";
    r.icon=hourIcon(r);
    return r;
  }
  /* найчастіша іконка вікна гри; за рівності — «гірша» (пізніша в цьому списку) */
  var SEV=["❔","☀️","🌤","⛅","☁️","🌫","🌦","🌧","🌨","⛈"];
  function dominant(rows){
    var c={},best=null;
    rows.forEach(function(r){c[r.icon]=(c[r.icon]||0)+1;});
    rows.forEach(function(r){var x=r.icon;if(best==null||c[x]>c[best]||(c[x]===c[best]&&SEV.indexOf(x)>SEV.indexOf(best)))best=x;});
    return best;
  }
  /* det — відповідь /v1/forecast, ens — /v1/ensemble (або null), date — "YYYY-MM-DD", time — час гри "HH:MM" */
  function build(det,ens,date,time){
    var h=(det&&det.hourly)||{}, t=h.time||[], eh=(ens&&ens.hourly)||{}, ei={}, at={};
    (eh.time||[]).forEach(function(x,i){ei[x]=i;});
    t.forEach(function(x,i){var r=hourRow(h,i,+x.slice(11,13),eh,ei[x]);if(r)at[x]=r;});
    function get(hr){return at[key(date,hr)]||null;}
    var m=/^(\d{1,2}):(\d{2})/.exec(time||"")||[0,21,0], start=(+m[1])*60+(+m[2]), end=start+GAME_MIN;
    var sh=Math.floor(start/60), eh2=Math.floor((end-1)/60), k, x;
    var rows=[]; for(k=H_FROM;k<=H_TO;k++)if((x=get(k)))rows.push(x);
    var win=[]; for(k=sh;k<=eh2;k++)if((x=get(k)))win.push(x);
    var game=null;
    if(win.length){
      var wet=win.filter(function(r){return r.wet;}), pick=function(f){return win.map(function(r){return r[f];});};
      game={t:med(pick("t")),app:med(pick("app")),mm:wet.reduce(function(s,r){return s+r.mm;},0),
        kind:!wet.length?null:wet.some(function(r){return r.kind==="snow";})?"snow":"rain",
        pp:max(pick("pp")),wind:med(pick("wind")),gust:max(pick("gust")),icon:dominant(win)};
    }
    var t0=get(sh), preWet=false, preSnow=false;
    for(k=sh-PRE_H;k<=eh2;k++)if((x=get(k))&&x.wet)preWet=true;
    for(k=sh-SNOW_H;k<=sh;k++)if((x=get(k))&&x.snow!=null&&x.snow>0)preSnow=true;
    var T0=t0?t0.t:null, slippery=T0!=null&&((preWet&&T0<=SLIP_T)||(preSnow&&T0<=0));
    var verdict=!game?null:game.kind||(game.pp!=null&&game.pp>=MAYBE?"maybe":"dry");
    var used=[]; MODELS.concat(SPARE).forEach(function(mm){if(rows.concat(win).some(function(r){return r.used.indexOf(mm[1])>=0;}))used.push(mm[1]);});
    return {date:date,time:hm(start),end:hm(end),startH:sh,endH:eh2,rows:rows,game:game,verdict:verdict,slippery:slippery,used:used,
      anyWarn:rows.some(function(r){return r.warn;}),ens:rows.some(function(r){return r.ens;})};
  }
  function deg(v){if(v==null)return "?°";v=v<0?-Math.round(-v):Math.round(v);return (v>0?"+":v<0?"−":"")+Math.abs(v)+"°";}
  function mm1(v,comma){var s=(Math.round(v*10)/10).toFixed(1);return comma?s.replace(".",","):s;}
  function head(r,city){var d=new Date(r.date+"T00:00:00Z");return "🌦 Погода · "+DAYS[d.getUTCDay()]+", "+pad2(d.getUTCDate())+"."+pad2(d.getUTCMonth()+1)+(city?" · "+city:"");}
  function gameLine(r){return CLOCK[r.startH%12]+" Гра "+r.time+"–"+r.end+(r.game?" "+r.game.icon:"");}
  function verdictLine(r){
    var g=r.game; if(!g)return "";
    var p=g.pp!=null?" · "+g.pp+"%":"";
    if(r.verdict==="rain")return "🌧 Дощ на гру: "+mm1(g.mm,1)+" мм"+p;
    if(r.verdict==="snow")return "🌨 Сніг на гру: "+mm1(g.mm,1)+" мм"+p;
    if(r.verdict==="maybe")return (g.t!=null&&g.t<=0?"🌨 Можливий сніг на гру":"🌦 Можливий дощ на гру")+p;
    return "✅ На гру сухо"+p;
  }
  /* картка гри: рядки (≤ ~32 символів) */
  function card(r){
    if(!r.game)return [gameLine(r),"Прогнозу на час гри ще немає"];
    var g=r.game, L=[gameLine(r),"🌡 "+deg(g.t)+(g.app!=null?", відчувається "+deg(g.app):""),verdictLine(r)];
    if(g.wind!=null)L.push("💨 "+Math.round(g.wind)+" м/с"+(g.gust!=null?", пориви до "+Math.round(g.gust):""));
    if(r.slippery)L.push("⚠️ Може бути слизько");
    return L;
  }
  /* значення години рядками (таблиця бота й смужка сайту) */
  function cell(r){
    return {hour:pad2(r.hour),icon:r.icon,t:deg(r.t),app:r.app==null?"—":deg(r.app),mm:r.mm==null?"—":mm1(r.mm,1),pp:r.pp==null?"—":r.pp+"%",
      wind:r.wind==null?"—":String(Math.round(r.wind)),warn:r.warn,game:false};
  }
  function cells(r){return r.rows.map(function(x){var c=cell(x);c.game=x.hour>=r.startH&&x.hour<=r.endH;return c;});}
  function padS(s,n){s=String(s);while(s.length<n)s=" "+s;return s;}
  /* моноширинна таблиця: шапка + рядок на годину; ширина 27 + іконка в кінці (+ « ⚠️») — ширина емодзі різна на платформах,
     тож вона не зсуває числові колонки */
  function hourly(r){
    return ["год"+padS("°",4)+" "+padS("відч.",5)+" "+padS("мм",4)+" "+padS("ймов",4)+" м/с"].concat(r.rows.map(function(x){
      var c=cell(x);
      return c.hour+" "+padS(c.t,4)+" "+padS(x.app==null?"—":"("+c.app.replace("°","")+")",5)+" "+padS(c.mm,4)+" "+padS(c.pp,4)+" "+padS(c.wind,3)+" "+c.icon+(c.warn?" ⚠️":"");
    }));
  }
  function footer(r,upd){return "Оновлено "+(upd||"")+(r.used.length?" · "+r.used.join(", "):"");}
  /* повний текст без розмітки */
  function text(r,o){
    o=o||{}; var L=[head(r,o.city)].concat(card(r),[""],hourly(r),["",footer(r,o.upd)]);
    if(r.anyWarn)L.push(LEGEND);
    return L.join("\n");
  }
  /* один рядок (картка запланованої гри на сайті) */
  function line(r){
    var g=r.game; if(!g)return "";
    return g.icon+" "+deg(g.t)+(g.kind?" · "+mm1(g.mm,1)+" мм":"")+(g.pp!=null?" · "+g.pp+"%":"")+(g.wind!=null?" · "+Math.round(g.wind)+" м/с":"")+" о "+r.time+(r.slippery?" · слизько ⚠️":"");
  }
  return {url:url,ensUrl:ensUrl,urls:urls,build:build,head:head,gameLine:gameLine,verdictLine:verdictLine,card:card,cell:cell,cells:cells,
    hourly:hourly,footer:footer,text:text,line:line,icon:icon,deg:deg,LEGEND:LEGEND,H_FROM:H_FROM,H_TO:H_TO,MODELS:MODELS,SPARE:SPARE,ENS:ENS};
}/*/WX*/)();
