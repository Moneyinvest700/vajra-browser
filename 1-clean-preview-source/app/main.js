'use strict';
const {app,BrowserWindow,WebContentsView,ipcMain,session,safeStorage,clipboard}=require('electron');
const fs=require('node:fs'),path=require('node:path');
app.setName('Vajra Browser Clean Preview');
const data=path.join(app.getPath('appData'),'VajraCleanPreview');
fs.mkdirSync(data,{recursive:true});app.setPath('userData',data);
let win,view,active=false,profile='Personal',loaded=false,failed=false,side=true;
let db={Personal:{bookmarks:[],history:[]},Work:{bookmarks:[],history:[]}};
const dbFile=path.join(data,'library.json'),vaultFile=path.join(data,'vault.enc');
try{const old=JSON.parse(fs.readFileSync(dbFile,'utf8'));for(const k of Object.keys(db)){for(const f of ['bookmarks','history']){if(Array.isArray(old[k]?.[f]))db[k][f]=old[k][f].filter(x=>typeof x==='string'&&valid(x)).slice(0,200);}}}catch{}
function valid(s){try{const u=new URL(s);return u.protocol==='https:'&&!!u.hostname&&!u.username&&!u.password;}catch{return false;}}
function normalize(s){s=String(s||'').trim();if(!s)return null;if(/^https:\/\//i.test(s))return valid(s)?s:null;if(/^[a-z]+:\/\//i.test(s))return null;const u=s.includes('.')&&!/\s/.test(s)?'https://'+s:'https://www.google.com/search?q='+encodeURIComponent(s);return valid(u)?u:null;}
function save(){try{fs.writeFileSync(dbFile,JSON.stringify(db),'utf8');}catch{}}
function notify(msg){if(win&&!win.isDestroyed())win.webContents.send('notice',String(msg));}
function emit(){if(win&&!win.isDestroyed())win.webContents.send('state',{profile,url:active&&view?view.webContents.getURL():'',side,active,bookmarks:db[profile].bookmarks,history:db[profile].history,vault:fs.existsSync(vaultFile)});}
function layout(){if(!win||!view||!active)return;const [w,h]=win.getContentSize();const x=side?220:0;view.setBounds({x,y:110,width:Math.max(1,w-x),height:Math.max(1,h-138)});}
function hide(){if(active&&view){win.contentView.removeChildView(view);active=false;}emit();}
function show(){if(!active){win.contentView.addChildView(view);active=true;}layout();}
function makeView(){if(view){hide();view.webContents.close();}
const ses=session.fromPartition('persist:vajra-clean-'+profile.toLowerCase());
ses.setPermissionRequestHandler((wc,perm,cb)=>cb(false));ses.setPermissionCheckHandler(()=>false);
view=new WebContentsView({webPreferences:{session:ses,nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,allowRunningInsecureContent:false}});
const wc=view.webContents;loaded=false;failed=false;
wc.setWindowOpenHandler(()=>({action:'deny'}));
wc.on('will-navigate',(e,url)=>{if(!valid(url))e.preventDefault();});
wc.on('will-redirect',(e,url)=>{if(!valid(url))e.preventDefault();});
wc.on('did-start-loading',()=>{loaded=false;failed=false;});
wc.on('did-fail-load',(e,code,desc,url,main)=>{if(main){failed=true;loaded=false;notify('Page could not load. Check network and address.');}});
wc.on('did-finish-load',()=>{const u=wc.getURL();if(!failed&&valid(u)){loaded=true;const list=db[profile].history;if(list[0]!==u){list.unshift(u);db[profile].history=list.slice(0,100);save();}}emit();});
wc.on('did-navigate-in-page',()=>emit());
}
function open(raw){const u=normalize(raw);if(!u){notify('Enter a valid HTTPS address.');return;}show();loaded=false;view.webContents.loadURL(u).catch(()=>{notify('Page could not load.');});emit();}
function authorized(e){return win&&!win.isDestroyed()&&e.sender===win.webContents&&e.senderFrame===win.webContents.mainFrame;}
ipcMain.handle('action',(e,action,value)=>{if(!authorized(e))throw Error('Denied');const wc=view.webContents;
switch(action){
case 'open':open(value);break;
case 'home':hide();break;
case 'back':if(active&&wc.navigationHistory.canGoBack())wc.navigationHistory.goBack();else hide();break;
case 'next':if(active&&wc.navigationHistory.canGoForward())wc.navigationHistory.goForward();break;
case 'reload':if(active)wc.reload();break;
case 'stop':if(active)wc.stop();break;
case 'sidebar':side=!side;layout();emit();break;
case 'profile':if(['Personal','Work'].includes(value)&&value!==profile){profile=value;makeView();}hide();break;
case 'bookmark':if(active&&loaded&&valid(wc.getURL())){const u=wc.getURL();if(!db[profile].bookmarks.includes(u)){db[profile].bookmarks.unshift(u);db[profile].bookmarks=db[profile].bookmarks.slice(0,200);save();}notify('Bookmark saved.');}else notify('Open a working page first.');break;
case 'copy':if(active&&valid(wc.getURL())){clipboard.writeText(wc.getURL());notify('Page address copied.');}break;
case 'library':hide();break;
case 'vaultSave':if(typeof value!=='string'||!value.trim()||value.length>8192||!safeStorage.isEncryptionAvailable()){notify('Secure storage unavailable or invalid token.');break;}try{fs.writeFileSync(vaultFile,safeStorage.encryptString(value));notify('Token encrypted for this Windows account. Activation is not connected.');}catch{notify('Secure storage failed.');}break;
default:break;}
emit();return true;});
app.whenReady().then(()=>{win=new BrowserWindow({width:1200,height:800,minWidth:760,minHeight:480,title:'Vajra Browser Clean Preview',backgroundColor:'#10141c',icon:path.join(__dirname,'logo.png'),webPreferences:{preload:path.join(__dirname,'preload.js'),contextIsolation:true,sandbox:true,nodeIntegration:false,webSecurity:true}});win.setMenuBarVisibility(false);win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',e=>e.preventDefault());win.loadFile('index.html');makeView();win.on('resize',layout);win.webContents.on('did-finish-load',emit);win.maximize();win.on('closed',()=>{if(view&&!view.webContents.isDestroyed())view.webContents.close();win=null;});});
app.on('window-all-closed',()=>app.quit());
