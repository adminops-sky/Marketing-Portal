// Invented answers of the two data providers for the local site and the browser tests. No request and no key leaves this computer.
// Loaded with NODE_OPTIONS=--import. The field names are the real ones of December 2026, every value is invented.
// These search words answer with a problem: refused, no credits, pause, broken, nothing.
// For businesses, "breaks later" has a broken second page, "too long" a next page that no address can hold, and "slow" takes a second for each page and never ends.
const outside=globalThis.fetch, hosts=['api.scrapecreators.com','api.creatorcrawl.com']
// Gemini suggests market words here and answers nothing else, so a key typed in a test goes nowhere. It takes a second, like the real one, so a test can type meanwhile.
const words=['توصيل مجاني','مطعم عائلي','free delivery','family meals']
const gemini=async init=>{
  await new Promise(done=>setTimeout(done,1000))
  return /"word"/.test(String(init?.body)) ? Response.json({candidates:[{content:{parts:[{text:JSON.stringify(words.map(word=>({word})))}]}}]}) : new Response('{}',{status:503})
}
const problems={refused:[401,'Invalid API key'],'no credits':[402,'Out of credits'],pause:[429,'Too many requests']}
const ago=days=>Date.now()-days*864e5

let number=0
const ad=(page_id,page_name,kind,likes,days,text,snapshot={})=>({ad_archive_id:String(880000000000000+ ++number),page_id,page_name,is_active:true,
  start_date:Math.floor(ago(days)/1000),start_date_string:new Date(ago(days)).toISOString(),end_date:null,publisher_platform:['FACEBOOK','INSTAGRAM'],url:'https://www.facebook.com/ads/library/?id=1',
  snapshot:{page_id,page_name,page_categories:[kind],page_like_count:likes,page_is_deleted:false,page_profile_uri:'https://www.facebook.com/invented',
    body:{text},title:null,caption:null,cards:[],link_url:null,cta_text:'Learn more',images:[],videos:[],...snapshot}})
const bakery=['990000000000001','Corner Bakery','Bakery',12400]
const pages=[[
  ad(...bakery,24,'Fresh bread every morning, order before ten and we bring it to your door the same day. Free delivery in Maadi for every order this month.'),
  ad(...bakery,9,'New: date cakes.'), ad(...bakery,3,'Open until midnight.'),
  ad('990000000000002','Second Shop','Restaurant',900,8,null,{cards:[{title:'Lunch',body:'Two meals for the price of one'},{title:'Dinner',body:'Grills'}]}),
  ad('990000000000003','مطعم ركن البيت','مطعم',45100,400,'أكل بيتي كل يوم، اطلب دلوقتي والتوصيل مجانا'),
  ad('990000000000004','Harbour Fish House','Seafood Restaurant',null,1,'{{product.brand}}'),
  ad('990000000000005','A person who cooks','Digital creator',88000,5,'My kitchen'), ad('990000000000006','Closed Diner','Restaurant',10,60,'Old page',{page_is_deleted:true}),
],[ad(...bakery,40,'Winter menu.'), ad('990000000000007','Garden Cafe','Cafe',1,2,'Breakfast all day')]]

const video=n=>({id:'73900000000000000'+(10+n),text:['شقق للبيع في التجمع الخامس بالتقسيط','جولة في شقة نموذجية','New flats, first look','أسعار الشقق السنة دي'][n%4]+' '+n,
  url:'https://www.tiktok.com/@invented.writer/video/73900000000000000'+(10+n),created_at:new Date(ago(n)).toISOString(),like_count:120*n,comment_count:4*n,share_count:n,save_count:2*n,view_count:9000*n,
  author:{id:'1',username:'invented.writer',display_name:'Invented Writer'},hashtags:[],media:[],mentions:[],music:null,platform:'tiktok',type:'video',duration_seconds:20+n})

function answer({pathname,searchParams}) {
  const word=searchParams.get('query'), cursor=searchParams.get('cursor')
  if (Object.hasOwn(problems,word)) return Response.json({success:false,error:problems[word][1]},{status:problems[word][0]})
  if (word==='broken' || (word==='breaks later' && cursor)) return new Response('<html>Bad gateway</html>',{status:502})
  if (pathname==='/v1/facebook/adLibrary/search/ads') {
    const searchResults=word==='nothing' ? [] : pages[cursor ? 1 : 0], next=word==='slow' ? (cursor ?? 'invented-page')+'-on' : word==='nothing' || cursor ? null : word==='too long' ? 'x'.repeat(8001) : 'invented-page-2'
    return Response.json({success:true,credits_charged:1,credits_remaining:900,searchResults,searchResultsCount:word==='nothing' ? 0 : pages.flat().length,cursor:next})
  }
  if (pathname==='/tiktok/search/keyword') return Response.json({data:word==='nothing' ? [] : Array.from({length:10},(_,n)=>video(n+1)),meta:{},page:{cursor:null,has_more:false}},
    {headers:{'x-credits-used':'1','x-credits-remaining':'900'}})
  // Every other address is a page or a group without a new post.
  return Response.json({success:true,credits_charged:1,data:[],items:[],comments:[]})
}

globalThis.fetch=async(input,init)=>{
  const url=new URL(input instanceof Request ? input.url : input,'http://localhost')
  if (url.hostname==='generativelanguage.googleapis.com') return gemini(init)
  if (hosts.includes(url.hostname) && url.searchParams.get('query')==='slow') await new Promise(done=>setTimeout(done,1000))
  return hosts.includes(url.hostname) ? answer(url) : outside(input,init)
}
