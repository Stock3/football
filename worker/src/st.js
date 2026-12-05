// АВТОМАТИЧНА КОПІЯ блоку ST з index.html — не редагувати тут. Оновити: node worker/sync.mjs
export const ST = (/*ST*/function(){
  var MS=[10,25,50,75,100,150,200,250,300,400,500];
  /* x — скасована гра: не йде ні в статистику, ні в оплату */
  function played(g){return !!g&&!g.x&&g.sy!=null&&g.sb!=null&&g.sy!==""&&g.sb!=="";}
  function onTeam(g,id){return (g.y||[]).indexOf(id)>=0?"y":(g.b||[]).indexOf(id)>=0?"b":null;}
  function sorted(list){return list.slice().sort(function(a,b){return a.date<b.date?-1:a.date>b.date?1:0;});}
  /* результат гри для сторони: my/op — голи, r — w|l|d */
  function res(g,side){var my=side==="y"?+g.sy:+g.sb, op=side==="y"?+g.sb:+g.sy;return {my:my,op:op,r:my>op?"w":my<op?"l":"d"};}
  function pts(x){return x.w*3+x.d;}
  /* поріг для рейтингу за %В і +/− */
  function minGames(n){return Math.max(3,Math.round(n*0.2));}
  function nextMs(v){for(var i=0;i<MS.length;i++)if(MS[i]>v)return MS[i];return Math.ceil((v+1)/100)*100;}
  /* сезони — роки з дат ігор; за замовчуванням — останній рік із зіграною грою (запланована гра наступного року не відкриває порожній сезон) */
  function years(games){var y={};(games||[]).forEach(function(g){y[String(g.date).slice(0,4)]=1;});return Object.keys(y).sort();}
  function defSeason(games){var pl=years((games||[]).filter(played)), ys=years(games);return pl.length?pl[pl.length-1]:ys.length?ys[ys.length-1]:"all";}
  function inSeason(g,season){return season==="all"||String(g.date).slice(0,4)===season;}
  /* зіграні ігри періоду за датою */
  function period(games,season){return sorted((games||[]).filter(function(g){return played(g)&&inSeason(g,season);}));}

  /* games — зіграні ігри за датою. players[id]: g,w,d,l,gf,ga,seq (w|l|d за порядком),months{YYYY-MM:n},t{y,b},pct,gd,att,bestStreak,cur{r,n}; pairs — пари однієї команди */
  function stats(games){
    var st={}, pairs={};
    function P(id){return st[id]||(st[id]={id:id,g:0,w:0,d:0,l:0,gf:0,ga:0,seq:[],months:{},t:{y:{g:0,w:0,d:0,l:0},b:{g:0,w:0,d:0,l:0}}});}
    games.forEach(function(g){
      [["y",+g.sy,+g.sb],["b",+g.sb,+g.sy]].forEach(function(t){
        var ids=g[t[0]]||[], my=t[1], op=t[2], r=my>op?"w":my<op?"l":"d";
        ids.forEach(function(id){var p=P(id);p.g++;p[r]++;p.t[t[0]].g++;p.t[t[0]][r]++;p.gf+=my;p.ga+=op;p.seq.push(r);var m=g.date.slice(0,7);p.months[m]=(p.months[m]||0)+1;});
        for(var i=0;i<ids.length;i++)for(var j=i+1;j<ids.length;j++){
          var k=[ids[i],ids[j]].sort().join("|"); var q=pairs[k]||(pairs[k]={a:k.split("|")[0],b:k.split("|")[1],g:0,w:0,d:0});
          q.g++; if(r==="w")q.w++; if(r==="d")q.d++;
        }
      });
    });
    Object.keys(st).forEach(function(id){
      var p=st[id]; p.pct=p.w/p.g; p.gd=(p.gf-p.ga)/p.g; p.att=games.length?p.g/games.length:0;
      var best=0,run=0; p.seq.forEach(function(r){run=r==="w"?run+1:0; if(run>best)best=run;}); p.bestStreak=best;
      var cur=0,last=p.seq[p.seq.length-1]; for(var i=p.seq.length-1;i>=0&&p.seq[i]===last;i--)cur++; p.cur={r:last,n:cur};
    });
    return {players:st,pairs:pairs};
  }
  /* місце за очками (серед усіх) і за %В (серед тих, хто зіграв ≥ minGames; rp null — замало ігор) */
  function rank(data,id,n){
    var s=data.players[id], rows=Object.keys(data.players).map(function(k){return data.players[k];});
    var rk=1+rows.filter(function(x){return pts(x)>pts(s);}).length;
    var mg=minGames(n), el=rows.filter(function(x){return x.g>=mg;}), rp=s.g>=mg?1+el.filter(function(x){return x.pct>s.pct;}).length:null;
    return {rk:rk,of:rows.length,rp:rp,el:el.length,mg:mg};
  }
  /* з ким найкраще/найгірше разом (≥3 спільних ігор) */
  function mates(data,id){
    var list=[]; Object.keys(data.pairs).forEach(function(k){var q=data.pairs[k]; if(q.g>=3&&(q.a===id||q.b===id))list.push({id:q.a===id?q.b:q.a,g:q.g,w:q.w,pct:q.w/q.g});});
    list.sort(function(a,b){return b.pct-a.pct||b.g-a.g;});
    var best=list.slice(0,3), worst=list.slice(-3).reverse().filter(function(m){return best.indexOf(m)<0;});
    return {best:best,worst:worst};
  }
  /* суперники (≥3 ігор один проти одного) */
  function rivals(id,games){
    var m={};
    games.forEach(function(g){
      var side=onTeam(g,id); if(!side)return;
      var r=res(g,side).r;
      (g[side==="y"?"b":"y"]||[]).forEach(function(o){var q=m[o]||(m[o]={id:o,g:0,w:0,d:0,l:0});q.g++;q[r]++;});
    });
    return Object.keys(m).map(function(k){return m[k];}).filter(function(q){return q.g>=3;});
  }
  /* кого найчастіше обігрує / кому найчастіше програє (до 3) */
  function foes(rv){
    var beat=rv.slice().sort(function(a,b){return b.w/b.g-a.w/a.g||b.g-a.g;}).filter(function(q){return q.w>0;}).slice(0,3);
    var lose=rv.slice().sort(function(a,b){return b.l/b.g-a.l/a.g||b.g-a.g;}).filter(function(q){return q.l>0&&beat.indexOf(q)<0;}).slice(0,3);
    return {beat:beat,lose:lose};
  }
  /* останні n ігор гравця, від найновішої: {g,side,my,op,r,mates[ids],gu,lion}; у profile() ще elo — зміна Elo за гру (null — немає) */
  function last(games,id,n){
    return games.filter(function(g){return onTeam(g,id);}).slice(-n).reverse().map(function(g){
      var side=onTeam(g,id), x=res(g,side);
      return {g:g,side:side,my:x.my,op:x.op,r:x.r,mates:(g[side]||[]).filter(function(p){return p!==id;}),gu:+(side==="y"?g.gy:g.gb)||0,lion:isLion(g,id)};
    });
  }
  /* ---- 🦁 Лев матчу: games[].lion — id переможців голосування (порожній масив — голосували, лева немає), lv — голосів у лева ---- */
  function isLion(g,id){return Array.isArray(g.lion)&&g.lion.indexOf(id)>=0;}
  /* скільки разів кожен був левом за період (зіграні ігри): {pid:n} */
  function lions(games,season){
    var m={}; period(games,season).forEach(function(g){(Array.isArray(g.lion)?g.lion:[]).forEach(function(id){m[id]=(m[id]||0)+1;});});
    return m;
  }
  function lionsOf(games,id,season){return lions(games,season)[id]||0;}
  /* лідери періоду за левами: [{id,n}] від більшого, рівні — за id */
  function lionLeaders(games,season){
    var m=lions(games,season);
    return Object.keys(m).map(function(id){return {id:id,n:m[id]};}).sort(function(a,b){return b.n-a.n||(a.id<b.id?-1:a.id>b.id?1:0);});
  }
  function first(games,id){for(var i=0;i<games.length;i++)if(onTeam(games[i],id))return games[i];return null;}
  /* усе для профілю гравця за період: car — за весь час (віхи), s — за період (null — не грав) */
  function profile(allGames,id,season,n){
    var all=period(allGames,"all"), games=season==="all"?all:period(allGames,season), car=stats(all).players[id]||null, data=stats(games), s=data.players[id]||null;
    var o={season:season,all:all,games:games,data:data,s:s,car:car,first:first(all,id),ms:car?{g:nextMs(car.g),w:nextMs(car.w)}:null};
    profileElo(o,allGames,id,season);
    o.lions=0; games.forEach(function(g){if(isLion(g,id))o.lions++;});
    if(!s)return o;
    o.rank=rank(data,id,games.length); o.mates=mates(data,id); o.foes=foes(rivals(id,games)); o.last=last(games,id,n||10);
    o.last.forEach(function(x){var e=eloGame(o.elo.E,x.g.id);x.elo=e?e[x.side]:null;});
    return o;
  }
  /* ---- Elo: нічого не зберігається, усе рахується з ігор ----
     кожен стартує з 1000; зіграні ігри за (дата, id); сила команди — середнє рейтингів її гравців,
     анонімні гості (gy/gb) — гравці з середнім рейтингом усіх справжніх гравців цієї гри;
     E = 1/(1+10^((Rсуп−Rком)/400)), S = 1 / 0.5 / 0; Δ = K·G·(S−E), K=24, G: різниця 0–1 → 1, 2 → 1.5, 3+ → (11+різниця)/8;
     кожен справжній гравець команди отримує той самий Δ (гостей не відстежуємо) */
  var ELO0=1000, ELOK=24;
  function eloG(diff){diff=Math.abs(diff);return diff<=1?1:diff===2?1.5:(11+diff)/8;}
  function eloExp(r,o){return 1/(1+Math.pow(10,(o-r)/400));}
  function byDateId(a,b){return a.date<b.date?-1:a.date>b.date?1:String(a.id)<String(b.id)?-1:String(a.id)>String(b.id)?1:0;}
  /* → {r:{pid:рейтинг}, h:{pid:[{date,gid,rating,delta}]}, g:{gid:{y,b,after:{pid:рейтинг}}}} (без округлення; показувати Math.round) */
  function elo(games){
    var list=(games||[]).filter(played).sort(byDateId), R={}, H={}, GM={};
    function cur(id){return R[id]!=null?R[id]:ELO0;}
    list.forEach(function(g){
      var y=g.y||[], b=(g.b||[]).filter(function(id){return y.indexOf(id)<0;}), all=y.concat(b);
      if(!all.length)return;
      var avg=all.reduce(function(s,id){return s+cur(id);},0)/all.length;
      function team(ids,n){var c=ids.length+n;return c?(ids.reduce(function(s,id){return s+cur(id);},0)+n*avg)/c:avg;}
      var ty=team(y,+g.gy||0), tb=team(b,+g.gb||0), sy=+g.sy, sb=+g.sb, S=sy>sb?1:sy<sb?0:0.5, G=eloG(sy-sb);
      var dy=ELOK*G*(S-eloExp(ty,tb)), db=ELOK*G*((1-S)-eloExp(tb,ty)), gm=GM[g.id]={y:dy,b:db,after:{}};
      [[y,dy],[b,db]].forEach(function(t){t[0].forEach(function(id){
        var r=cur(id)+t[1]; R[id]=r; gm.after[id]=r; (H[id]||(H[id]=[])).push({date:g.date,gid:g.id,rating:r,delta:t[1]});
      });});
    });
    return {r:R,h:H,g:GM};
  }
  /* зміна Elo за гру: {y, b — Δ команди (b = −y), after:{pid: рейтинг після гри}} справжніх гравців; null — гра не зіграна / без гравців */
  function eloGame(E,gid){return (E&&E.g&&E.g[gid])||null;}
  /* ціле зі знаком: "+12", "−8" (справжній мінус), "0" (−0 теж) */
  function eloSign(x){var v=Math.round(x);return v>0?"+"+v:v<0?"−"+(-v):"0";}
  function eloCur(E,id){return E.r[id]!=null?E.r[id]:ELO0;}
  /* рейтинг на кінець дня date (ігри цього дня враховано) */
  function eloAt(E,id,date){var h=E.h[id]||[], r=ELO0;for(var i=0;i<h.length&&h[i].date<=date;i++)r=h[i].rating;return r;}
  /* за період: r — рейтинг на кінець періоду, d — зміна (r − рейтинг перед першою грою періоду), n — ігор; null — не грав */
  function eloOf(E,id,season){
    var h=(E.h[id]||[]).filter(function(x){return inSeason(x,season);});
    if(!h.length)return null;
    var a=h[0], z=h[h.length-1];
    return {r:z.rating,d:z.rating-(a.rating-a.delta),n:h.length};
  }
  /* місце за рейтингом на кінець періоду серед тих, хто зіграв у періоді ≥ mg ігор (rk null — замало ігор) */
  function eloRank(E,season,id,mg){
    var me=eloOf(E,id,season), el=Object.keys(E.h).map(function(k){return eloOf(E,k,season);}).filter(function(x){return x&&x.n>=mg;});
    return {rk:me&&me.n>=mg?1+el.filter(function(x){return x.r>me.r;}).length:null,of:el.length,mg:mg};
  }
  function profileElo(o,allGames,id,season){
    var E=elo(allGames); o.elo={cur:eloCur(E,id),p:eloOf(E,id,season),rank:eloRank(E,season,id,minGames(o.games.length)),played:!!E.h[id],E:E};
  }
  /* ---- 📊 Підсумки сезону ----
     місця 1–3 з поділом (місце = 1 + скільки строго кращих; рівні — одна група): items [{id,v,…}] → [{place,items}] */
  function topPlaces(items){
    var s=items.slice().sort(function(a,b){return b.v-a.v||(a.id<b.id?-1:a.id>b.id?1:0);}), out=[];
    for(var i=0;i<s.length;i++){
      var g=out[out.length-1];
      if(g&&g.items[0].v===s[i].v)g.items.push(s[i]);
      else if(i<3)out.push({place:i+1,items:[s[i]]});
      else break;
    }
    return out;
  }
  function firstPlace(items){var t=topPlaces(items);return t.length?t[0].items:[];}
  /* усе з зіграних ігор сезону season (рік); ach — блок ACH (необовʼязково: без нього досягнень немає).
     n, goals, avg, gy/gb — голи жовтих/синіх, yw/bw/dr — перемоги жовтих/синіх і нічиї;
     top/rout — найрезультативніші ігри / найбільші розгроми [{gid,date,sy,sb,t,m}] (усі рівні, за датою);
     games, pct (лише g ≥ mg = 40% ігор сезону, вгору), elo (рейтинг після останньої гри сезону), lions, ach — місця 1–3 [{place,items}];
     gain — найбільший приріст Elo за сезон, streak — найдовша серія перемог {v,from,to}, pair — найкраща пара (≥ pairMin ігор разом) {a,b,w,g,v}: лише перше місце (усі рівні);
     novices — перша гра взагалі в цьому сезоні (у першому сезоні з даними — порожньо); players — різних гравців */
  function seasonSummary(games,players,season,ach){
    var all=(games||[]).filter(played).sort(byDateId), P=all.filter(function(g){return inSeason(g,season);});
    var o={season:season,n:P.length,goals:0,avg:0,gy:0,gb:0,yw:0,bw:0,dr:0,top:[],rout:[],games:[],pct:[],mg:Math.ceil(P.length*2/5),elo:[],gain:[],lions:[],ach:[],streak:[],pair:[],pairMin:10,novices:[],players:0};
    if(!P.length)return o;
    var maxT=-1, maxM=0;
    P.forEach(function(g){
      var y=+g.sy, b=+g.sb, x={gid:g.id,date:g.date,sy:y,sb:b,t:y+b,m:Math.abs(y-b)};
      o.gy+=y; o.gb+=b; if(y>b)o.yw++; else if(b>y)o.bw++; else o.dr++;
      if(x.t>maxT){maxT=x.t;o.top=[x];}else if(x.t===maxT)o.top.push(x);
      if(x.m>0&&x.m>maxM){maxM=x.m;o.rout=[x];}else if(x.m>0&&x.m===maxM)o.rout.push(x);
    });
    o.goals=o.gy+o.gb; o.avg=o.goals/o.n;
    var data=stats(P), ids=Object.keys(data.players).sort();
    o.players=ids.length;
    o.games=topPlaces(ids.map(function(id){return {id:id,v:data.players[id].g};}));
    o.pct=topPlaces(ids.filter(function(id){return data.players[id].g>=o.mg;}).map(function(id){var p=data.players[id];return {id:id,v:p.w/p.g,w:p.w,g:p.g};}));
    var E=elo(games), eo=[];
    ids.forEach(function(id){var e=eloOf(E,id,season);if(e)eo.push({id:id,v:Math.round(e.r),d:Math.round(e.d)});});
    o.elo=topPlaces(eo);
    o.gain=firstPlace(eo.filter(function(x){return x.d>0;}).map(function(x){return {id:x.id,v:x.d};}));
    var L=lions(games,season);
    o.lions=topPlaces(Object.keys(L).map(function(id){return {id:id,v:L[id]};}));
    if(ach&&ach.all){
      var A=ach.all(games,players), ac=[];
      Object.keys(A).forEach(function(id){var n=A[id].filter(function(e){return inSeason(e,season);}).length;if(n)ac.push({id:id,v:n});});
      o.ach=topPlaces(ac);
    }
    var sk=[];
    ids.forEach(function(id){
      var run=0, from=null, best={v:0};
      P.forEach(function(g){
        var s=onTeam(g,id); if(!s)return;
        if(res(g,s).r==="w"){if(!run)from=g.date;run++;if(run>best.v)best={id:id,v:run,from:from,to:g.date};}else run=0;
      });
      if(best.v>=2)sk.push(best);
    });
    o.streak=firstPlace(sk);
    o.pair=firstPlace(Object.keys(data.pairs).map(function(k){var q=data.pairs[k];return {id:k,a:q.a,b:q.b,w:q.w,g:q.g,v:q.w/q.g};}).filter(function(q){return q.g>=o.pairMin;}));
    /* у першому сезоні з даними новачки — усі: порівнювати немає з чим, тож список порожній */
    if(!inSeason(all[0],season))o.novices=ids.filter(function(id){var f=first(all,id);return f&&inSeason(f,season);});
    return o;
  }
  return {MS:MS,played:played,onTeam:onTeam,sorted:sorted,res:res,pts:pts,minGames:minGames,nextMs:nextMs,years:years,defSeason:defSeason,inSeason:inSeason,period:period,
    stats:stats,rank:rank,mates:mates,rivals:rivals,foes:foes,last:last,first:first,profile:profile,isLion:isLion,lions:lions,lionsOf:lionsOf,lionLeaders:lionLeaders,
    ELO0:ELO0,ELOK:ELOK,eloG:eloG,eloExp:eloExp,elo:elo,eloCur:eloCur,eloAt:eloAt,eloOf:eloOf,eloRank:eloRank,eloGame:eloGame,eloSign:eloSign,
    topPlaces:topPlaces,seasonSummary:seasonSummary};
}/*/ST*/)();
