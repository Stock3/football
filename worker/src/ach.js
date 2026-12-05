// АВТОМАТИЧНА КОПІЯ блоку ACH з index.html — не редагувати тут. Оновити: node worker/sync.mjs
export const ACH = (/*ACH*/function(){
  function plural(n,f){var a=n%10,b=n%100;return f[a===1&&b!==11?0:a>=2&&a<=4&&(b<10||b>=20)?1:2];}
  var GAMES=["гра","гри","ігор"], WINS=["перемога","перемоги","перемог"], DRAWS=["нічия","нічиї","нічиїх"], TIMES=["раз","рази","разів"];
  var CATS=[["games","Ігри"],["wins","Перемоги"],["streak","Серія перемог"],["lions","Леви"],["noskip","Без пропусків"],["margin","Різниця в перемозі"],["clean","Суха перемога"],["draws","Нічиї"],["special","Особливі"]];
  /* [cat, id, need, emoji, name, desc] */
  var RAW=[
    ["games","g1",1,"👟","Дебют"],["games","g5",5,"🚶","Не випадковий перехожий"],["games","g10",10,"🏠","Прописка на штучці"],
    ["games","g25",25,"🎟️","Абонемент"],["games","g50",50,"🌱","Частина газону"],["games","g100",100,"🗿","Пам'ятник біля воріт"],
    ["wins","w5",5,"😋","Смак перемоги"],["wins","w10",10,"🔁","Звичка вигравати"],["wins","w25",25,"🏆","Колекціонер перемог"],
    ["wins","w50",50,"🤕","Головний біль суперників"],["wins","w100",100,"💯","Сотня в кишені"],
    ["streak","s2",2,"✌️","Не випадковість"],["streak","s3",3,"🎩","Хет-трик"],["streak","s4",4,"🚀","Розгін"],["streak","s5",5,"🌊","На хвилі"],
    ["streak","s6",6,"🏎️","Без гальм"],["streak","s7",7,"🎰","Магічна сімка"],["streak","s8",8,"⚡","Невгамовний"],["streak","s9",9,"🌪️","Дев'ятий вал"],
    ["streak","s10",10,"🏰","Династія"],["streak","s15",15,"🏛️","Ера домінування"],
    ["lions","l1",1,"🐾","Перший рик"],["lions","l5",5,"🦁","Грива росте"],["lions","l10",10,"👑","Король прайду"],["lions","l15",15,"🌅","Легенда савани"],
    ["noskip","n5",5,"✅","Без відмазок"],["noskip","n10",10,"🦾","Залізний"],["noskip","n15",15,"💼","Як на роботу"],["noskip","n30",30,"🙉","Пропускати? Не чув"],
    ["margin","m5",5,"💥","Без шансів"],["margin","m10",10,"🔨","Рознос"],["margin","m15",15,"😈","Знущання за правилами"],
    ["clean","cs",1,"🔒","Замок на воротах","перемога на нуль"],
    ["draws","d1",1,"🤝","Мирова"],["draws","d3",3,"🕊️","Дипломат"],["draws","d5",5,"⚖️","Майстер компромісу"],["draws","d10",10,"🏔️","Швейцарія"],
    ["special","col",10,"🎨","Різнобарвний","10+ ігор за жовтих і 10+ за синіх"],
    ["special","ret",1,"🪃","Повернення","гра після 90+ днів перерви"],
    ["special","bday",1,"🎂","Іменинник","перемога у свій день народження"],
    ["special","pair",25,"👯","Нерозлучні","25 ігор в одній команді з тим самим гравцем"]
  ];
  var RET_DAYS=90;
  function descOf(cat,n){
    if(cat==="games")return n+" "+plural(n,GAMES);
    if(cat==="wins")return n+" "+plural(n,WINS);
    if(cat==="streak")return n+" "+plural(n,WINS)+" поспіль";
    if(cat==="lions")return "лев матчу "+n+" "+plural(n,TIMES);
    if(cat==="noskip")return n+" "+plural(n,GAMES)+" поспіль без пропусків";
    if(cat==="margin")return "перемога з різницею "+n+"+";
    if(cat==="draws")return n+" "+plural(n,DRAWS);
    return "";
  }
  var LIST=RAW.map(function(r){return {id:r[1],cat:r[0],name:r[4],emoji:r[3],desc:r[5]||descOf(r[0],r[2]),need:r[2]};});
  var BY={}; LIST.forEach(function(a){BY[a.id]=a;});
  /* «ще N» має сенс лише для лічильників; для решти (різниця, суха, повернення, ДН) — лише умова */
  var COUNT={games:1,wins:1,streak:1,lions:1,noskip:1,draws:1,col:1,pair:1};

  function played(g){return !!g&&!g.x&&g.sy!=null&&g.sb!=null&&g.sy!==""&&g.sb!=="";}
  function byDateId(a,b){return a.date<b.date?-1:a.date>b.date?1:String(a.id)<String(b.id)?-1:String(a.id)>String(b.id)?1:0;}
  function list(games){return (games||[]).filter(played).sort(byDateId);}
  function side(g,id){return (g.y||[]).indexOf(id)>=0?"y":(g.b||[]).indexOf(id)>=0?"b":null;}
  function days(a,b){return Math.round((Date.parse(b+"T00:00:00Z")-Date.parse(a+"T00:00:00Z"))/864e5);}
  function leap(y){return (y%4===0&&y%100!==0)||y%400===0;}
  /* місяць-день ДН («MM-DD») з bd «YYYY-MM-DD» (рік може бути порожній: «--MM-DD» / «-MM-DD»); 29.02 у невисокосний рік — 28.02 */
  function bdOn(bd,date){
    var m=String(bd||"").match(/^(?:\d{4}|-)?-(\d{2})-(\d{2})$/); if(!m)return false;
    var md=m[1]+"-"+m[2], d=String(date).slice(5);
    return md===d||(md==="02-29"&&d==="02-28"&&!leap(+String(date).slice(0,4)));
  }
  function playerOf(players,id){for(var i=0;i<(players||[]).length;i++)if(players[i]&&players[i].id===id)return players[i];return null;}

  /* прохід по іграх: e — {id:{gid,date}} уперше досягнуті, v — поточні значення для прогресу */
  function scan(games,players,id){
    var L=list(games), p=playerOf(players,id), e={}, c={g:0,w:0,d:0,lions:0,run:0,ns:0,m:0,cs:0,y:0,b:0,ret:0,bday:0,pair:0}, mates={}, prev=null;
    function hit(cat,val){LIST.forEach(function(a){if(a.cat===cat&&!e[a.id]&&val>=a.need)e[a.id]=true;});}
    L.forEach(function(g){
      var s=side(g,id);
      if(!s){c.ns=0;return;}
      var my=s==="y"?+g.sy:+g.sb, op=s==="y"?+g.sb:+g.sy, r=my>op?"w":my<op?"l":"d", before={};
      LIST.forEach(function(a){before[a.id]=!!e[a.id];});
      c.g++; c[s]++; c.ns++;
      if(r==="w"){c.w++;c.run++;if(my-op>c.m)c.m=my-op;if(op===0)c.cs=1;if(p&&bdOn(p.bd,g.date))c.bday=1;}else c.run=0;
      if(r==="d")c.d++;
      if(Array.isArray(g.lion)&&g.lion.indexOf(id)>=0)c.lions++;
      if(prev&&days(prev,g.date)>=RET_DAYS)c.ret=1;
      prev=g.date;
      (g[s]||[]).forEach(function(o){if(o!==id&&(s==="y"||(g.y||[]).indexOf(o)<0)){mates[o]=(mates[o]||0)+1;if(mates[o]>c.pair)c.pair=mates[o];}});
      hit("games",c.g);hit("wins",c.w);hit("streak",c.run);hit("lions",c.lions);hit("noskip",c.ns);hit("margin",r==="w"?my-op:0);hit("clean",c.cs);hit("draws",c.d);
      if(!e.col&&Math.min(c.y,c.b)>=10)e.col=true;
      if(!e.ret&&c.ret)e.ret=true;
      if(!e.bday&&c.bday)e.bday=true;
      if(!e.pair&&c.pair>=25)e.pair=true;
      LIST.forEach(function(a){if(e[a.id]===true&&!before[a.id])e[a.id]={gid:g.id,date:g.date};});
    });
    var v={games:c.g,wins:c.w,streak:c.run,lions:c.lions,noskip:c.ns,margin:c.m,clean:c.cs,draws:c.d,col:Math.min(c.y,c.b),ret:c.ret,bday:c.bday,pair:c.pair};
    return {e:e,v:v};
  }
  /* здобуті: [{id,gid,date}] у порядку LIST (gid/date — гра, де досягнуто вперше) */
  function earned(games,players,id){
    var e=scan(games,players,id).e;
    return LIST.filter(function(a){return e[a.id];}).map(function(a){return {id:a.id,gid:e[a.id].gid,date:e[a.id].date};});
  }
  /* ще не здобуті: [{id,cur,need,left}] у порядку LIST; left — скільки лишилось (null, де «ще N» не має сенсу) */
  function progress(games,players,id){
    var x=scan(games,players,id);
    return LIST.filter(function(a){return !x.e[a.id];}).map(function(a){
      var key=a.cat==="special"?a.id:a.cat, cur=x.v[key]||0;
      return {id:a.id,cur:cur,need:a.need,left:COUNT[key]?Math.max(1,a.need-cur):null};
    });
  }
  /* усі гравці: {pid:[{id,gid,date}]} — хто є в players або грав */
  function all(games,players){
    var ids={}, out={};
    (players||[]).forEach(function(p){if(p&&p.id)ids[p.id]=1;});
    list(games).forEach(function(g){(g.y||[]).concat(g.b||[]).forEach(function(id){ids[id]=1;});});
    Object.keys(ids).forEach(function(id){out[id]=earned(games,players,id);});
    return out;
  }
  return {CATS:CATS,LIST:LIST,BY:BY,RET_DAYS:RET_DAYS,played:played,bdOn:bdOn,earned:earned,progress:progress,all:all};
}/*/ACH*/)();
