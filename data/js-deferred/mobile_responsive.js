// ==UserScript==
// @name          WhatsApp (Responsive mode)
// @description	  WhatsApp web is now responsive
// @authors       Adrian Campos Garrido, Pierre Parent
// @version       20251009
// @include       https://*.whatsapp.com/*
// ==/UserScript==

//Here is the code structure:
//
//SECTION1:   Layer of abstraction for WhatsApp web page, allows to manipulate objects with clear names
//            If something breaks because of a change upstream that's where you want to start investigating
//
//SECTION2:   Main() function that is called when it is detected that the main view has loaded
//            It sets everything up. See subsections bellow
//
//SECTION3:   Click handler: this allows to intercept any click made by the user and do
//
//SECTION4:   Navigation functions showchatWindow() and showchatList() to switch from chatview to chatlist
//
//SECTION5:   Functions to add navigation buttons to headers (back button to go back to chatlist and leftmenu button)
//
//SECTION6:   Function To display or hide left menu
//
//SECTION7:   Code for Quick copy to ClipBoard
//
//SECTION8:   Pre-Loader: this code executes before the mainview is started. Its role is to detect when the mainview is started
//            And to make responsive anything that displays before the mainview
//
//SECTION9:  function to handle contactInfo pannel
//
//SECTION10:  Declare global variables and useful functions
//
//SECTION11:  Request Desktop Notification permission, on load
//
//SECTION12:  Detect Audio évents to trigger Notifications
//                to detect audio notifications
//
//SECTION13:  Handle blob downloads Workaround. 
//               This work with qml-download-helper-module to allow downloads
//               Despite that Qt5 does not support download from blobs.


//SECTION2 subsections:

//SECTION2.1 Avoid opening the keyboard when entering a chat
//              by listening to focusin
//
//SECTION2.2 Fix emoticons panel
//
//SECTION2.3 Open left panel when changes are detected in it
//
//SECTION2.4 global mutation observer


//---------------------------------------------------------------
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//  SECTION1:   Layer of abstraction for WhatsApp web page
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//---------------------------------------------------------------


// KARERE: the host never defines appConfig; default it so the Quick Copy listeners do not throw.
var appConfig = window.appConfig = window.appConfig || { enableQuickCopy: false };
var mainCompleted = false;

var indexChatList=4;

const My= {
  app: () => document.querySelector("#app"),
  browser: () => document.getElementById('app').getElementsByClassName('browser')[0] ,
  
  //MainWrapper stuff (element class two)----------------------------------------------------
  mainWrapper: () => document.querySelector('.two'),  
    unkownSection1: () => document.querySelector('.two').children[indexChatList-2],
      unkownSection2: () => document.querySelector('.two').children[indexChatList-2].children[0],  
    overlayMenus: () => document.querySelector('.two').children[indexChatList-1],
      uploadPannel: () => document.querySelector('.two').children[indexChatList-1].children[1], //(to upload photos/videos/document)    
      leftSettingPannel: () => document.querySelector('.two').children[indexChatList-1].children[0], // leftMenus (Settings, status, community, profile, ...)
    chatList: () => document.querySelector('.two').children[indexChatList],
      chatListHeader: () => document.querySelector('.two').children[indexChatList].querySelector('header').querySelector('header'),
    chatWindow: () => document.querySelector('.two').children[indexChatList+1],
      chatHeader: () => document.querySelector('.two').children[indexChatList+1].querySelector('header'),
    contactInfo: () => document.querySelector('.two').children[indexChatList+3],
  //-------------------------------------------------------------------------------------------

  upperWrapper: () => document.querySelector('.three'),
      
  leftMenu: () => document.querySelector('header'),

  
  smileyWrapper: () => document.getElementById('expressions-panel-container'),
  smileyPanel: () => document.querySelector('#expressions-panel-container > :first-child > :first-child'),
  
  newChatButton: () => document.querySelector('[data-icon="new-chat-outline"]').parentElement.parentElement,
  // The archived entry sits above the conversation grid. childNodes[0] is often a
  // text node, and the grid itself must not be treated as the archived control.
  archivedChatButton: () => {
    var pane = document.querySelector('#pane-side');
    if (!pane) return null;
    var first = pane.firstElementChild;
    if (!first || first.getAttribute('role') === 'grid') return null;
    if (first.querySelector('[role="grid"]')) return null;
    return first;
  }, 
  
  //Landing elements (Only present temporarilly while whatsapp is loading)
  landingWrapper: () => document.querySelector('.landing-wrapper'),
  landingHeader: () => document.querySelector('.landing-header'),
  mainDiv: () =>  document.querySelector("div#main"),
  chatHeader: () =>  document.querySelector("div#main").querySelector("header"),
  
  dialog: () =>document.querySelector('[role="dialog"]'),
  callsDialog: ()  =>document.querySelector('#wa-popovers-bucket').firstChild, 
  
  
  linkedDevicesInstructions: () => document.querySelector('#link-device-instructions-list'),
  loginView: () => document.querySelector('#link-device-instructions-list').parentElement.parentElement.parentElement.parentElement.parentElement,
  
  
  //-----------------------------------------------------------------------------------------
  isInCommunityPannel: () => (document.querySelector("[role=navigation]") != null),
  isElementInChatlist: (el) => ( el.closest('[role="grid"]')!= null ),
  isElementChatOpenerInCommunityPanel: (el) => My.leftSettingPannel().contains(lastClickEl) && lastClickEl.closest('[role="listitem"]') && lastClickEl.closest('[role="listitem"]').querySelector("[title]"),
  isAPossibleChatOpener: (el) => (el.closest("[role=listitem]") != null)
};


function findIndexChatList()
{
  const parent = document.querySelector('.two');
indexChatList =
  parent &&
  (() => {
    const grid = parent.querySelector('[role="grid"]');
    if (!grid) return -1;

    let child = grid;

    while (child.parentElement !== parent) {
      child = child.parentElement;
      if (!child) return -1;
    }

    return Array.from(parent.children).indexOf(child) ;
  })();
  console.log("Index Chat List:"+indexChatList);
}


//----------------------------------------------s--------------------------------------------------
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
// SECTION2:   Main() function that is called when it is detected that the main view has loaded
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//------------------------------------------------------------------------------------------------
function main(){
  console.log("Call main function")
  
  My.overlayMenus().style.width="0";
  showchatlist();  
  My.chatList().style.minWidth = "100%"
  My.chatWindow().style.minWidth = "100%" 
  My.chatWindow().style.maxWidth = "100%"  
  My.chatWindow().style.width = "100%"   
  My.mainWrapper().style.minWidth = 'auto';
  My.mainWrapper().style.minHeight = 'auto';
  My.unkownSection1().style.borderInlineStartWidth = "0" ;
  My.chatList().style.paddingLeft="0px"
  
  // Handle contactInfo Openned panel
  if (My.contactInfo() !== undefined){
        inchatcontactandgroupinfo();
  }
      


  addLeftMenuButtonToChatList();
  
   if (My.leftMenu()) {
     My.leftMenu().style.display = 'none';
   }
    
  //-------------------------------------
  //SECTION2.2   Fix emoticons panel
  //-------------------------------------
  if (My.smileyWrapper()) {
    const observer = new MutationObserver((mutationsList) => {
          My.smileyPanel().style.transformOrigin = "left bottom";
          My.smileyPanel().classList.add('emojiDialog') 
    });
    observer.observe(My.smileyWrapper(), { childList: true, subtree: true });
  }
  
  //------------------------------------------------------------
  //SECTION2.3 Open left panel when changes are detected in it
  //------------------------------------------------------------
  if (My.leftSettingPannel()) {
    setTimeout( () => {
    const observer = new MutationObserver((mutationsList) => {
          karereOnLeftPanelMutation();
    });
    observer.observe(My.leftSettingPannel(), { childList: true, subtree: true });
    },35)
  }

  My.chatList().classList.add("NavSidebar");
     
  //Send theme information to mainView
  console.log("[ThemeBackgroundColorDebug]"+getComputedStyle(My.leftMenu()).getPropertyValue('--WDS-surface-default').trim());

  //Request by default webnofications permission
  Notification.requestPermission();

}


  
  // //Adapt fontsize
     try {
       //Handle lock screen
        addCss('main { width: 100% !important; height: 100%; padding: 0 !important; position: fixed; left:0; top: 0; border-radius:0 !important; padding-left:5%; } '); 
        addCss(".customDialog { transform: scaleX(0.8) scaleY(0.8) !important; transition: transform 0.3s ease !important; }");
        addCss('.customDialog:has([direction="vertical"]) { transform: scaleX(0.55) scaleY(0.55) !important; padding-top: 5% !important; padding-left: 5% !important; height: 180% !important; }');
         addCss('[data-animate-modal-body="true"]:has([direction="vertical"]) > * { height: 100% !important; } ');
        addCss(".emojiDialog { transform: scaleX(0.66) scaleY(0.66) !important; transition: transform 0.3s ease !important; transformOrigin = left bottom !important; left:2% !important; }"); 
        addCss(".NavSidebar { transition: transform 0.25s ease-in-out !important }")
        addCss(".message-out {  padding-right: 20px !important; }");
        addCss(".message-in {  padding-left: 20px !important; }");  
        addCss('[data-animate-dropdown-item="true"] { left: 2vw !important ; } ');
    } catch (e) { console.log("Error while applying css: "+e) }

  // Listener prioritaire pour Enter
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    if( My.leftSettingPannel().contains(lastClickEl) && lastClickEl.isContentEditable )
    {
    lastClickEl=null;
    console.log("Stoping Enter propagation");
    e.stopImmediatePropagation(); 
    let text = lastFocusEl.innerText || lastFocusEl.textContent;
    if ( text.charAt(text.length - 1) === " " )
    {
              console.log("clean Search");
              sent=0;
              moveCursorRight()    
                lastFocusEl.dispatchEvent(new KeyboardEvent('keydown', {
                     key: 'Backspace',
                     code: 'Backspace',
                     bubbles: true
                 }));
                
      }
    }
    // Karere: blur-after-send dismisses the on-screen keyboard on a phone, but
    // the mobile layout is also used on desktop (narrow/forced window) where
    // there's no OSK — there it just drops focus and you must re-click. Only
    // blur on touch devices so desktop keeps the message box focused.
    if (navigator.maxTouchPoints > 0) {
      console.log('Enter pressed, blur !');
      lastFocusEl.blur();
    }
  }
}, true); // <-- "true" pour écouter en phase capture (avant les listeners normaux)



   //--------------------------------------------------------------
   // SECTION2.1 Avoid opening the keyboard when entering a chat
  //              by listening to focusin
  //---------------------------------------------------------------
  document.body.addEventListener('focusin', (event) => {
    lastFocusEl = event.target;
    
    if ( lastFocusEl.isContentEditable )
    {
        var sent = 0;
        var timeout;
        
        if ( editObserver != null )
        editObserver.disconnect();

        editObserver = new MutationObserver(() => {
          clearTimeout(timeout);

          timeout = setTimeout(() => {
            const editableElement = lastFocusEl;
            let text = editableElement.innerText || editableElement.textContent;
            // KARERE PATCH (#159): upstream inserts a trailing space after the
            // first character to coax Ubuntu Touch's on-screen keyboard. Karere's
            // "mobile" layout is a narrow desktop window with a real keyboard, so
            // this just inserts a stray space after the first letter typed —
            // disabled here. (`sent` stays 0, so the cleanup branch below is inert.)
            if ( false && ! text.includes(' ') &&  text.trim().length > 0 && sent ==0 )
            {
              console.log("Add space at the end");
              document.execCommand("insertText", false, " ");
              sent=1
            }
            if ( text.trim() === '' && sent === 1 )
            {
              console.log("clean 1");
              sent=0;
              moveCursorRight()    
                editableElement.dispatchEvent(new KeyboardEvent('keydown', {
                     key: 'Backspace',
                     code: 'Backspace',
                     bubbles: true
                 }));
                
            }
               
          }, 100);
        });

        editObserver.observe(lastFocusEl, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true
        }); 
      
    }
    
    var footerEl = document.querySelector('footer');
    // KARERE: only on touch devices; on a desktop window focus without a click is a keyboard user.
    if ( navigator.maxTouchPoints > 0 && lastFocusEl.isContentEditable  && (!lastClickEl || ! lastClickEl.isContentEditable ) )
    {
      lastFocusEl.blur();
      lastFocusEl.setAttribute('contenteditable', false);
      lastFocusEl.classList.add('contenteditableDisabled');
      if (footerEl) footerEl.style.paddingBottom="0";      
    }
    
    if ( footerEl && ! footerEl.contains(lastFocusEl) )
      {
        footerEl.style.paddingBottom="0";
      }
    
    if (My.chatWindow().contains(lastFocusEl))
    {
      calculateSecondaryChatWindowOpen();
    }
    
  });
  
   //------------------------------------------------------------
  //SECTION2.4 global mutation observer
  //------------------------------------------------------------
  const observer3 = new MutationObserver((mutations, obs) => {
    
    if (My.dialog())
    {
      My.dialog().style.minWidth="100%"
      My.dialog().firstChild.classList.add('customDialog')
    }
    
    backupBackButton()
    karereEnsureArchivedBack()
    karereOnMainMaybeChanged()
    
  });
  // Observe the whole body
  observer3.observe(document.body, {
    childList: true,
    subtree: true
  });  
  


//-----------------------------------------------------------------------------------------
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//  SECTION3:   Click handler: this allows to intercept any click made by the user and do
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//-----------------------------------------------------------------------------------------

function moveCursorRight() {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;

    const range = sel.getRangeAt(0);
    const node = range.startContainer;

    if (node.nodeType === Node.TEXT_NODE) {
        let offset = range.startOffset + 1;
        offset = Math.min(offset, node.textContent.length);

        const newRange = document.createRange();
        newRange.setStart(node, offset);
        newRange.collapse(true);

        sel.removeAllRanges();
        sel.addRange(newRange);
    }
}


var editObserver=null;

document.addEventListener("mousedown", (event) => {
    //---------------------------------------------------------------------------------
   //!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
   // Important section: Handle navigation towards chatWindow
   //!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
  //----------------------------------------------------------------------------------  
  karereOnChatPointer(event.target, true);
}, true);

window.addEventListener("click", function() {
  //Register Last clicked element
  lastClickEl=event.target;
  karereOnChatPointer(lastClickEl, false);
  
  setTimeout( () => {
  calculateSecondaryChatWindowOpen();
  },5);
  setTimeout( () => {
  //(Re)-enable content Editable ( If it was disabled when "OnFocus" was called without click)
  if ( lastClickEl.closest('.contenteditableDisabled') !== null  )
  {
    var editableEl=lastClickEl.closest('.contenteditableDisabled');
    lastClickEl.closest('.contenteditableDisabled').setAttribute('contenteditable', true);
    lastClickEl.closest('.contenteditableDisabled').classList.remove('contenteditableDisabled') 
    editableEl.focus();
     if ( document.querySelector('footer') && document.querySelector('footer').contains(lastClickEl) )
      {
        console.log("Add margin");
        try
        {
        var keyboardHeight = Math.round(parseFloat(window.__cmdParams.keyboardHeight) /parseFloat(window.__cmdParams.forceScale));
        document.querySelector('footer').style.paddingBottom=`${keyboardHeight}px`;
        }
        catch (e) { /* safe */ }
      }  
  }
  if ( lastClickEl.querySelector('.contenteditableDisabled') !== null  )
  {
    var editableEl=lastClickEl.querySelector('.contenteditableDisabled');
    lastClickEl.querySelector('.contenteditableDisabled').setAttribute('contenteditable', true);
    lastClickEl.querySelector('.contenteditableDisabled').classList.remove('contenteditableDisabled') 
    editableEl.focus();
  }
  },5);
  
}, true); 


function calculateSecondaryChatWindowOpen()
{
  // KARERE: showchatWindow() blurs the composer, and WhatsApp focuses it again.
  // While a chat is already on screen — or while showchatWindow is still on the
  // stack — calling it from this focus path loops forever (archived overlay).
  if (karereShowingChat || karereSuppressChatOpen) return;
  // The archived list is the foreground. A focused #main chat (often the previously
  // open one, or the first archived row WhatsApp selects) must not cover it.
  if (karereArchivedListActive && !karereOpeningArchivedChat) return;
  try {
    if (My.chatList() && My.chatList().style.transform == "translateX(-100%)") return;
  } catch (e) { return; }
  if (karereIsArchivedListTarget(lastClickEl)) return;

  if ( My.isInCommunityPannel() )
  {
  //Special detect for in-community Panel
    if (My.isElementChatOpenerInCommunityPanel(lastClickEl))
    {
        showchatWindow();
    }
  }
  else
  {
    //If the focus was requested to ChatWindow
    if (My.chatWindow().contains(lastFocusEl) )
    {
      //Click form Settings Panel (except community panel) -> proceed and open the chatWindow
        if( My.leftSettingPannel().contains(lastClickEl) && ! lastClickEl.isContentEditable )
        {
        console.log("test1!!!!!!!!!!!!");
        //We have clicked on an element of left window
        showchatWindow();
        }
        //If we have a click on an orpheline listitem proceed as well
        else if ( ! My.app().contains(lastClickEl) && My.isAPossibleChatOpener(lastClickEl) )
        {
          showchatWindow();
        }
    }
  }
}

window.addEventListener("click", function() {
  setTimeout( () => {
  backupBackButton();
  },400);
  //Backup Back button
  setTimeout( () => {
  backupBackButton();
  },4000);
})

//---------------------------------------------------------------------
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//SECTION4:   Navigation functions showchatWindow() and showchatList()
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//---------------------------------------------------------------------
function showchatlist(){
  // Coming back from a chat opened out of the archived list: reveal that
  // list again, full width, with the nav rail hidden. A second Back (WhatsApp's
  // own header control, or ours) returns to the main chat list.
  var restoreArchived = karereChatOpenedFromArchived;
  karereChatOpenedFromArchived = false;
  karereChatWanted = false;
  karereUncoverChat();

  if (restoreArchived) {
    karereArchivedListActive = true;
    karerePresentArchivedList();
  } else {
    // The rail is visible for Settings and the other left menus. Archived
    // keeps it hidden, so this only runs for those menus.
    if ( My.leftMenu() && My.leftMenu().style.display != 'none')
      toggleLeftMenu()
    karereArchivedListActive = false;
  }
  
  //Slide back Chatlist panel to main view  
  My.chatList().style.transition= "transform 0.25s ease-in-out !important";
  My.chatList().style.position= 'absolute';
  My.chatList().style.transform= 'translateX(0)'; 
  My.chatList().style.left = "0";
  My.chatList().style.visibility = "visible";
  
  
  document.querySelectorAll(".contenteditableDisabled").forEach(el2 => {
    el2.classList.remove('contenteditableDisabled') 
    el2.setAttribute("contenteditable", "true");
  });

  if (restoreArchived) karerePresentArchivedList();
}

function showchatWindow(){
  // Re-entering from our own blur (focusin → calculateSecondary) never returns.
  // While the archived list is what the user opened, #main staying populated
  // must not slide that stale chat over the list.
  if (karereShowingChat || karereSuppressChatOpen) return;
  if (karereArchivedListActive && !karereOpeningArchivedChat) {
    karereLog("show-chat-blocked", "archived-list");
    return;
  }
  karereLog("show-chat", karereChatOpenedFromArchived ? "from-archived" : "main");
  karereChatWanted = true;
  karereShowingChat = true;
  try {
  karereBackButtonAttempts = 0;
  //Make sure to unfocus any focused élément of previous view
   var active = document.activeElement;
   if (active && active.blur) active.blur();
   
   // Fill the window from the left edge. translateX(-100%) on a list that is
   // inset by the nav rail otherwise leaves a strip of avatars beside the chat.
   My.chatWindow().style.position="absolute"
   My.chatWindow().style.left="0"
   My.chatWindow().style.right="0"
   My.chatWindow().style.top="0"
   My.chatWindow().style.minWidth = "100%" 
   My.chatWindow().style.maxWidth = "100%"  
   My.chatWindow().style.width = "100%"
   My.chatWindow().style.zIndex = "2"
   try { if (My.mainWrapper()) My.mainWrapper().style.overflow = "hidden"; } catch (e) { /* safe */ }
   try { My.chatList().style.visibility = "visible"; } catch (e) { /* safe */ }
   
   //Slide Chatlist panel to the left
   My.chatList().style.transition= "transform 0.25s ease-in-out !important";
   My.chatList().style.position= 'absolute'; 
   My.chatList().style.transform= "translateX(-100%)";
   
  //Hide left menu (in case it was oppened)
   setMenuButtonState(false);
   My.leftMenu().style.display = 'none';
   My.unkownSection2().style.minWidth = "100%"

    try {
      var archivedPanel = My.leftSettingPannel();
      if (archivedPanel && lastClickEl && archivedPanel.contains(lastClickEl) && karereIsConversationClick(lastClickEl))
        karereChatOpenedFromArchived = true;
    } catch (e) { /* safe */ }

   // The archived list is the left drawer, a sibling painted over #main.
   // The Settings layout leaves that drawer at width 100%, so the chat never appears.
   if (karereChatOpenedFromArchived || karereOpeningArchivedChat)
     karereHideArchivedDrawer();
   else {
    My.overlayMenus().style.minWidth = "100%"
    My.overlayMenus().style.width="100%";
    My.uploadPannel().style.width="100%";
    My.uploadPannel().style.minWidth="100%";
    try { if (My.leftSettingPannel()) My.leftSettingPannel().style.display="none"; } catch (e) { /* safe */ }
   }
    
    // Handle contactInfo Openned panel
    if (My.contactInfo() !== undefined){
        inchatcontactandgroupinfo();
    }
  
    addBackButtonToChatViewWithTimeout();
    setTimeout(function () {
      try {
        if (My.chatList() && My.chatList().style.transform == "translateX(-100%)")
          My.chatList().style.visibility = "hidden";
      } catch (e) { /* safe */ }
    }, 300);
    mainCompleted = true;
    if (karereOpeningArchivedChat) karereArchivedListActive = false;
  } finally {
    karereShowingChat = false;
    karereOpeningArchivedChat = false;
  }
}

function addBackButtonToChatViewWithTimeout()
{
      //Add back Button
    setTimeout(() => {
        addBackButtonToChatView();
    }, 20);

    setTimeout(() => {
    addBackButtonToChatView();
    }, 300);    
    
    setTimeout(() => {
    addBackButtonToChatView();
    }, 1500); 
  
}

function backupBackButton()
{
 var list;
 try { list = My.chatList(); } catch (e) { return; }
 if (!list || list.style.transform != "translateX(-100%)") return;
 if (karereRestoringList) return;
 var mainEl = null;
 var headerEl = null;
 try { mainEl = My.mainDiv(); } catch (e) { mainEl = null; }
 if (mainEl) {
   try { headerEl = My.chatHeader(); } catch (e) { headerEl = null; }
 }
 if ( mainEl && headerEl )
 {
    if (! headerEl.querySelector('#back_button') )
    {
      // A header that immediately drops the node must not be fought forever.
      if (karereBackButtonAttempts >= 5) return;
      karereBackButtonAttempts++;
      addBackButtonToChatView();
    }
    else karereBackButtonAttempts = 0;
 }
 else if (!karereChatWanted)
 {
    // Slid off-screen without a conversation (archived list/overlay). Put the
    // list back once; showchatWindow() is what had hidden it. A chat the user
    // just opened is not this case: WhatsApp removes #main and mounts the new
    // one a moment later, and sliding back here hides that chat.
    karereRestoringList = true;
    try { showchatlist(); }
    finally { karereRestoringList = false; }
 }
 karereEnsureArchivedBack();
}


//---------------------------------------------------------------
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//  SECTION5:   Functions to add navigation buttons to headers 
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//---------------------------------------------------------------

//------------------------------------------------------------------------------------
//          Function do add a button to access left menu
//                 inside main chat list header
//------------------------------------------------------------------------------------
function addLeftMenuButtonToChatList(){
  
    if (  My.chatListHeader() && My.chatListHeader().firstChild && ! My.chatListHeader().querySelector('.added_menu_button') )
    {
    addCss(".added_menu_button span { display:block; height: 100%; width: 100%;}.added_menu_button {  z-index:500; width:50px; height:45px; } html[dir] .added_menu_button { border-radius:50%; } html[dir=ltr] .added_menu_button { right:11px } html[dir=rtl] .added_menu_button { left:11px } .added_menu_button { color:inherit; cursor:pointer } .added_menu_button svg { display:block } .added_menu_button .karere-ico-collapse { display:none } .added_menu_button.karere-menu-open .karere-ico-expand { display:none } .added_menu_button.karere-menu-open .karere-ico-collapse { display:block } .svg_back { transform: rotate(90deg); height: 100%;}");

    var newHTML         = document.createElement('div');
    newHTML.className += "added_menu_button";
    newHTML.style = "";
    newHTML.addEventListener("click", toggleLeftMenu);    
    newHTML.innerHTML   = '<a href="javascript:void(0);" ><span class="html-span" style="height:50px; width:60px;"><div class="html-div" style="padding:10px; --x-transform: none;"><div aria-expanded="false" aria-haspopup="menu" aria-label="MenuLeft" class=""><div class="html-div"><span aria-hidden="true" data-icon="karere-sidebar-toggle"><svg class="karere-ico-expand" viewBox="0 0 24 24" height="24" width="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"></rect><path d="M9 4v16"></path><path d="M14 9l3 3-3 3"></path></svg><svg class="karere-ico-collapse" viewBox="0 0 24 24" height="24" width="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"></rect><path d="M9 4v16"></path><path d="M17 9l-3 3 3 3"></path></svg></span></div><div class="html-div" role="none" data-visualcompletion="ignore" style="inset: 0px;"></div></div></div></span></a>';
    
    //Insert it, TODO improve the way it is inserted
          My.chatListHeader().firstChild.style.width="calc(100% - 40px)";
          My.chatListHeader().prepend(newHTML); 
    }
  
    
}



//-----------------------------------------------------------------------------
//         Function to add a back button in chat view header
//              To go back to main chat list view
//----------------------------------------------------------------------------
function addBackButtonToChatView(){

    var header = null;
    try { header = My.chatHeader(); } catch (e) { header = null; }
    if (!header) return;

    if (!document.getElementById('karere-back-button-css'))
    addCss(".back_button span { display:block; height: 100%; width: 100%;}.back_button {  z-index:200; width:37px; height:45px; } html[dir] .back_button { border-radius:50%; } html[dir=ltr] .back_button { right:11px } html[dir=rtl] .back_button { left:11px } .back_button { color:inherit } .back_button path { fill:currentColor; fill-opacity:1 } .svg_back { transform: rotate(90deg); height: 100%;}", 'karere-back-button-css');
    
    var newHTML         = document.createElement('div');
    newHTML.className += "back_button";
    newHTML.style = "";
    newHTML.addEventListener("click", showchatlist);
    newHTML.innerHTML   = "<span data-icon='left' id='back_button' ><svg class='svg_back' id='Layer_1' xmlns='http://www.w3.org/2000/svg' viewBox='0 0 21 21' width='21' height='21'><path fill='currentColor' fill-opacity='1' d='M4.8 6.1l5.7 5.7 5.7-5.7 1.6 1.6-7.3 7.2-7.3-7.2 1.6-1.6z'></path></svg></span>";

    if (! header.querySelector('#back_button') )
        header.prepend(newHTML);
}

//------------------------------------------------------------------------------------
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//  SECTION6:        Function To display or hide left menu
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//------------------------------------------------------------------------------------
function setMenuButtonState(open){
  var btn = document.querySelector('.added_menu_button');
  if (btn) btn.classList.toggle('karere-menu-open', open);
}

function toggleLeftMenu(){
  if (My.leftMenu()) {
      if ( My.leftMenu().style.display == 'none' )
      {
        setMenuButtonState(true);
        My.leftMenu().style.display = 'block';
        My.unkownSection2().style.minWidth = "90%"
        My.chatList().style.transform= '';
        My.chatList().style.position= 'static';

        My.overlayMenus().style.width="100%";
        My.overlayMenus().style.minWidth = "90%"
        
        
        My.uploadPannel().style.width="";
        My.uploadPannel().style.minWidth="";   
        My.leftSettingPannel().style.display="";
        My.leftSettingPannel().style.maxWidth="85%";            
        My.leftSettingPannel().style.minWidth="85%";  
        My.chatWindow().style.position="absolute"
        My.chatWindow().style.left="0"
        My.leftMenu().style.marginRight="-1px"
        My.chatList().style.paddingLeft="0px"
        
      }
      else
      {
        setMenuButtonState(false);
        My.chatWindow().style.position=""
        My.chatWindow().style.left=""
        My.chatList().style.position= 'absolute';
        My.chatList().style.transform= 'translateX(0)';
        My.overlayMenus().style.minWidth = "0%"
        My.overlayMenus().style.width="0%";
        setTimeout(() => {
           My.leftMenu().style.display = 'none';
           My.unkownSection2().style.minWidth = "100%"   
        }, 500);
        //Send theme information to mainView when closing menus
          console.log("[ThemeBackgroundColorDebug]"+getComputedStyle(My.leftMenu()).getPropertyValue('--WDS-surface-default').trim());
      }
  }
}


//-------------------------------------------------------------------------------------
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//                  SECTION7:   Code for Quick ClipBoard
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//-------------------------------------------------------------------------------------
// Ensemble pour garder la trace des div déjà sélectionnées
var copiedMessage1;
var copiedMessage2;

document.addEventListener("touchend", () => {
  if (appConfig.enableQuickCopy)
  {
  const selection = window.getSelection();
  const selectedText = selection.toString().trim();
  if (selectedText.length > 0) {
  const node = selection.anchorNode;
  const div = node?.nodeType === 1 ? node.closest("div") : node?.parentElement?.closest("div");
  
 
    if (div && !div.isContentEditable && copiedMessage1!=div&& copiedMessage2!=div) {
          copiedMessage1=div;
          copiedMessage2=div;
          const range = document.createRange();
          range.selectNodeContents(div);
          selection.removeAllRanges();
          selection.addRange(range);
          const originalHTML = div.innerHTML;
          div.querySelectorAll('img').forEach(img => {
              const altText = img.getAttribute('alt') || '';
              const textNode = document.createTextNode(altText);
            img.replaceWith(textNode);
          });          
          console.log("[ClipBoardCopy]" + window.getSelection().toString());
          div.innerHTML=originalHTML;
          selection.removeAllRanges();
    }
  }
  }
});
   
window.addEventListener("click", function() {
  if (appConfig.enableQuickCopy)
  {
  setTimeout(function() {
    // Handle events for Quick Copy to Clipboard
    const selection = window.getSelection();
    const selectedText = selection.toString().trim();

    if (selectedText.length === 0) {
      if (copiedMessage1) copiedMessage1 = null;
      else copiedMessage2 = null;
    }
  }, 800); // délai en millisecondes
  }
});

//-------------------------------------------------------------------------------
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//SECTION8:   Pre-Loader: this code executes before the mainview is started.
//         First resize after loading the web 
//    (temporary timeout only running at the begining)
////!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//-------------------------------------------------------------------------------
var check = 0;
var checkExist = setInterval(function() {
    if (My.landingWrapper()) {
      My.landingWrapper().style.minWidth = 'auto';
      My.landingHeader().style.display = 'none';
    }
    if (My.linkedDevicesInstructions())
    {
      //Make the login page responsive
      My.loginView().style.width="100%"
      My.loginView().style.height="100%"
      My.loginView().style.position="fixed"
      My.loginView().style.left="0"
      My.loginView().style.top="0"
      My.loginView().style.borderRadius= "0";
      My.loginView().style.paddingLeft= "5%";
      My.linkedDevicesInstructions().parentElement.parentElement.style.transformOrigin="left";
      My.linkedDevicesInstructions().parentElement.parentElement.style.transform="scaleX(0.8) scaleY(0.8)";
      console.log("[HideAppControls]")
    }
    if (My.mainWrapper() && My.mainWrapper().childNodes.length) {
      if ( check == 0 ) {
        clearInterval(checkExist);
        console.log("[HideAppControls]")
        //main();
        check = 1;
      }
    }
}, 1000);


// KARERE: one diagnostic line if WhatsApp renamed a class this script depends on.
setTimeout(function () {
  try {
    if (!mainCompleted && document.querySelector('[role="grid"]'))
      console.warn("karere mobile layout: chat list present but main() never completed; WhatsApp markup may have changed");
  } catch (e) { /* safe */ }
}, 20000);

var mainWrapperExisted=false;

// Création du MutationObserver
const observer = new MutationObserver((mutationsList) => {
  for (const mutation of mutationsList) {
    // On regarde uniquement les ajouts et suppressions d'enfants
    if (mutation.type === 'childList') {
      
      if ( My.mainWrapper() !== null && mainWrapperExisted == false )
          findIndexChatList();
      
      if (My.mainWrapper() !== null && mainWrapperExisted == false && ! My.chatListHeader().querySelector('.added_menu_button') ) {
        main();
        
      }
       mainWrapperExisted=My.mainWrapper()!== null;
    }
  }
});

// Configuration du listener
observer.observe(document.body, {
  childList: true, // On observe les ajouts/suppressions d'enfants
  subtree: true    // On observe aussi les descendants, pas seulement le parent direct
});


     
//----------------------------------------------------------------------------
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//          SECTION9:  function to handle contactInfo pannel
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//----------------------------------------------------------------------------

function inchatcontactandgroupinfo(){
  if (My.contactInfo()){
      //We need for this section to use absolute postion
      My.contactInfo().style.position= "absolute";
      My.contactInfo().style.width = "100%";
      My.contactInfo().style.maxWidth = "100%";  
      My.contactInfo().style.pointerEvents="none";
      My.contactInfo().style.zIndex = "3";
  }
}

//----------------------------------------------------------------------------
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//   SECTION10:  Declare global variables and useful functions
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//----------------------------------------------------------------------------

// Declare variables
updatenotificacion = 0;
allownotification = 0;
var lastClickEl=null;
var lastFocusEl=null;
var firstChatLoad=1;

// KARERE: archived-list navigation. The archived view is an overlay (or a list
// swapped into the side pane), not a #main conversation. showchatWindow() must
// not run for it, and must not re-enter while its own blur() is moving focus.
var karereShowingChat = false;
var karereChatOpenedFromArchived = false;
var karereRestoringList = false;
var karereBackButtonAttempts = 0;
var karereArchivedBackAttempts = 0;
// The archived list itself is on screen. A populated #main must not cover it.
var karereArchivedListActive = false;
// Set only for the click that opens a chat out of that list, so showchatWindow may run.
var karereOpeningArchivedChat = false;
// Set while Back from the archived list returns to the main list.
var karereSuppressChatOpen = false;
// showchatWindow() ran because the user opened a chat. WhatsApp then replaces
// #main asynchronously; that gap must not be treated as "slide back to the list".
var karereChatWanted = false;
var karereWatchMain = false;
var karereMainKey = "";

function karereHasArchiveIcon(root) {
  if (!root || !root.querySelectorAll) return false;
  var icons = root.querySelectorAll('[data-icon]');
  for (var i = 0; i < icons.length; i++) {
    var name = icons[i].getAttribute('data-icon') || '';
    if (/archive/i.test(name) && !/unarchive/i.test(name)) return true;
  }
  var titles = root.querySelectorAll('svg title');
  for (var j = 0; j < titles.length; j++) {
    var text = titles[j].textContent || '';
    if (/archive/i.test(text) && !/unarchive/i.test(text)) return true;
  }
  return false;
}

function karereIsOwnNavTarget(el) {
  return !!(el && el.closest && (el.closest('#karere_archived_back') || el.closest('#back_button')));
}

function karereIsArchivedListTarget(el) {
  if (!el) return false;
  if (el.nodeType !== 1) el = el.parentElement;
  if (!el || !el.closest) return false;
  var control = null;
  try { control = My.archivedChatButton(); } catch (e) { control = null; }
  if (control && control.nodeType === 1 && (control === el || control.contains(el))) return true;
  // The archived entry is a button (locale-independent archive icon). A conversation
  // row is not a button; icons inside an open chat are not the list toggle.
  if (el.closest('#main')) return false;
  var host = el.closest('button, [role="button"], [role="row"], [role="listitem"], [role="gridcell"]');
  if (host && karereHasArchiveIcon(host)) return true;
  // European locales label the control "Archived", "Archivados", "Archiviert", …
  // Keep this to the control itself; a conversation title must not match.
  var button = el.closest('button, [role="button"]');
  if (button && !button.closest('#main')) {
    var label = (button.getAttribute('aria-label') || '').trim();
    if (/^archiv/i.test(label) && label.length < 32) return true;
  }
  return false;
}

function karereInArchivedDrawer(el) {
  if (!el || !el.closest) return false;
  var panel = null;
  try { panel = My.leftSettingPannel(); } catch (e) { panel = null; }
  if (panel && panel.contains(el)) return true;
  if (!karereArchivedListActive) return false;
  try { return !!(My.chatList() && My.chatList().contains(el)); } catch (e) { return false; }
}

function karereIsConversationClick(el) {
  if (!el || el.nodeType !== 1 || !el.closest) return false;
  if (el.closest("#main") || karereIsOwnNavTarget(el) || karereIsArchivedBackTarget(el)) return false;
  var row = el.closest('[role="row"], [role="listitem"], [role="gridcell"]');
  if (!row) return false;
  // The Archivados screen is the left drawer, not the main chat grid. Every
  // row there is a conversation. The grid check is only how the main list opens.
  if (karereInArchivedDrawer(el)) return true;
  if (karereIsArchivedListTarget(el)) return false;
  return !!el.closest('[role="grid"]');
}

function karereOnChatPointer(el, fromMouseDown) {
  if (!el) return;
  var kind = "other";
  if (karereIsOwnNavTarget(el)) kind = "own-back";
  else if (karereIsArchivedBackTarget(el)) kind = "archived-back";
  else if (karereIsConversationClick(el) && karereInArchivedDrawer(el)) kind = "archived-row";
  else if (karereIsArchivedListTarget(el)) kind = "archived-toggle";
  else if (My.isElementInChatlist(el)) kind = "main-row";
  karereLog("click", kind + (fromMouseDown ? " down" : ""));
  if (kind === "own-back") {
    if (karereArchivedListActive && el.closest && el.closest("#karere_archived_back"))
      karereNoteLeaveArchivedList();
    return;
  }
  if (kind === "archived-back") {
    karereNoteLeaveArchivedList();
    return;
  }
  if (kind === "archived-row") {
    karereOpeningArchivedChat = true;
    karereChatOpenedFromArchived = true;
    karereArmMainWatch();
    if (fromMouseDown) requestAnimationFrame(function () { showchatWindow(); });
    else showchatWindow();
    return;
  }
  if (kind === "archived-toggle") {
    karereArchivedListActive = true;
    karereOpeningArchivedChat = false;
    karereChatWanted = false;
    karereWatchMain = false;
    setTimeout(function () {
      if (karereArchivedListActive && !karereChatWanted) karerePresentArchivedList();
    }, 0);
    return;
  }
  if (kind === "main-row" && (fromMouseDown || My.chatList().style.transform != "translateX(-100%)")) {
    karereArmMainWatch();
    if (fromMouseDown) requestAnimationFrame(function () { showchatWindow(); });
    else showchatWindow();
  }
}

function karereHideArchivedDrawer() {
  karereLog("hide-drawer", "");
  try {
    var overlay = My.overlayMenus();
    if (overlay) {
      overlay.style.width = "0";
      overlay.style.minWidth = "0";
      overlay.style.maxWidth = "0";
      overlay.style.visibility = "hidden";
      overlay.style.pointerEvents = "none";
    }
  } catch (e) { /* safe */ }
  try {
    var panel = My.leftSettingPannel();
    if (panel) {
      panel.style.display = "none";
      panel.style.visibility = "hidden";
    }
  } catch (e) { /* safe */ }
  try {
    var chat = My.chatWindow();
    if (chat) {
      chat.style.position = "fixed";
      chat.style.left = "0";
      chat.style.top = "0";
      chat.style.right = "0";
      chat.style.width = "100%";
      chat.style.height = "100%";
      chat.style.zIndex = "20";
    }
  } catch (e) { /* safe */ }
}

function karereMainKeyNow() {
  var main = null;
  var header = null;
  try { main = My.mainDiv(); } catch (e) { main = null; }
  if (!main) return "";
  try { header = My.chatHeader(); } catch (e) { header = null; }
  var titled = header && header.querySelector("[title]");
  var text = (titled && (titled.getAttribute("title") || titled.textContent)) || (header && header.textContent) || "";
  return String(text).replace(/\s+/g, " ").trim().slice(0, 120);
}

function karereArmMainWatch() {
  karereWatchMain = true;
  karereMainKey = karereMainKeyNow();
  karereLog("arm-main", karereMainKey);
}

function karereOnMainMaybeChanged() {
  if (!karereWatchMain) return;
  var key = karereMainKeyNow();
  if (!key || key === karereMainKey) return;
  karereLog("main-changed", karereMainKey + " -> " + key);
  karereMainKey = key;
  karereWatchMain = false;
  if (karereChatOpenedFromArchived) karereOpeningArchivedChat = true;
  showchatWindow();
  if (karereChatOpenedFromArchived) karereHideArchivedDrawer();
}

function karereUncoverChat() {
  try {
    var chat = My.chatWindow();
    if (!chat) return;
    chat.style.position = "";
    chat.style.left = "";
    chat.style.right = "";
    chat.style.top = "";
    chat.style.height = "";
    chat.style.zIndex = "";
  } catch (e) { /* safe */ }
}

function karereDebug() {
  try {
    var store = window.localStorage;
    return !!(store && store.getItem("karere-mobile-debug") === "1");
  } catch (e) { return false; }
}

function karereLog(event, detail) {
  if (!karereDebug()) return;
  try { console.log("[karere-mobile]", event, detail == null ? "" : detail); } catch (e) { /* safe */ }
}

function karerePresentArchivedList() {
  karereLog("show-archived-list", "");
  // A row click re-renders this pane (selection) and then replaces #main.
  // Pulling the list back on that mutation is what left the chat hidden.
  if (karereChatWanted || karereOpeningArchivedChat) return;
  // Same full-bleed treatment as the main chat list: the nav rail stays hidden
  // and the list uses the whole window. toggleLeftMenu() is the Settings path
  // and would show the rail with the list at 85% width.
  karereArchivedListActive = true;
  try { if (My.leftMenu()) My.leftMenu().style.display = "none"; } catch (e) { /* safe */ }
  setMenuButtonState(false);
  try {
    var section = My.unkownSection2();
    if (section) section.style.minWidth = "100%";
  } catch (e) { /* safe */ }
  try {
    var overlay = My.overlayMenus();
    if (overlay) {
      overlay.style.visibility = "visible";
      overlay.style.pointerEvents = "";
      overlay.style.width = "100%";
      overlay.style.minWidth = "100%";
      overlay.style.maxWidth = "100%";
    }
  } catch (e) { /* safe */ }
  try {
    var panel = My.leftSettingPannel();
    if (panel) {
      panel.style.display = "";
      panel.style.visibility = "visible";
      panel.style.width = "100%";
      panel.style.minWidth = "100%";
      panel.style.maxWidth = "100%";
    }
  } catch (e) { /* safe */ }
  try {
    var list = My.chatList();
    if (list) {
      list.style.transition = "transform 0.25s ease-in-out";
      list.style.position = "absolute";
      list.style.left = "0";
      list.style.width = "100%";
      list.style.minWidth = "100%";
      list.style.transform = "translateX(0)";
      list.style.visibility = "visible";
    }
  } catch (e) { /* safe */ }
  karereUncoverChat();
  karereEnsureArchivedBack();
}

function karereShowMainList() {
  karereArchivedListActive = false;
  karereChatOpenedFromArchived = false;
  karereOpeningArchivedChat = false;
  karereChatWanted = false;
  karereUncoverChat();
  try { if (My.leftMenu()) My.leftMenu().style.display = "none"; } catch (e) { /* safe */ }
  setMenuButtonState(false);
  try {
    var overlay = My.overlayMenus();
    if (overlay) {
      overlay.style.width = "0";
      overlay.style.minWidth = "0";
      overlay.style.maxWidth = "";
    }
  } catch (e) { /* safe */ }
  try {
    var list = My.chatList();
    if (list) {
      list.style.position = "absolute";
      list.style.left = "0";
      list.style.width = "100%";
      list.style.minWidth = "100%";
      list.style.transform = "translateX(0)";
      list.style.visibility = "visible";
    }
  } catch (e) { /* safe */ }
}

function karerePanelLooksArchived() {
  var panel = null;
  try { panel = My.leftSettingPannel(); } catch (e) { return false; }
  if (!panel) return false;
  if (karereHasArchiveIcon(panel)) return true;
  // The click already identified Archivados; the pane then grows a chat grid.
  return karereArchivedListActive && !!panel.querySelector('[role="grid"]');
}

function karereOnLeftPanelMutation() {
  if (karereChatWanted || karereOpeningArchivedChat) return;
  var list = null;
  var menu = null;
  try { list = My.chatList(); menu = My.leftMenu(); } catch (e) { return; }
  if (!menu || !list) return;
  if (menu.style.display != "none") return;
  if (list.style.transform == "translateX(-100%)") return;
  if (lastClickEl != null && My.isAPossibleChatOpener(lastClickEl) && !My.app().contains(lastClickEl)) return;
  if (karereArchivedListActive || karerePanelLooksArchived()) {
    karerePresentArchivedList();
    return;
  }
  console.log("toggle menu");
  toggleLeftMenu();
}

function karereIsArchivedBackTarget(el) {
  if (!el || el.nodeType !== 1 || !el.closest) return false;
  if (el.closest("#karere_archived_back")) return true;
  if (!karereArchivedListActive) return false;
  if (el.closest("#main")) return false;
  var header = el.closest("header");
  if (!header) return false;
  var onArchivedSurface = false;
  try { onArchivedSurface = My.leftSettingPannel() && My.leftSettingPannel().contains(header); } catch (e) {}
  if (!onArchivedSurface) {
    try { onArchivedSurface = My.chatList() && My.chatList().contains(header) && karereHasArchiveIcon(My.chatList()); } catch (e) {}
  }
  if (!onArchivedSurface) return false;
  var button = el.closest("button, [role='button']");
  if (!button || !header.contains(button)) return false;
  if (karereHasArchiveIcon(button)) return false;
  return true;
}

function karereNoteLeaveArchivedList() {
  karereSuppressChatOpen = true;
  karereArchivedListActive = false;
  karereChatOpenedFromArchived = false;
  karereOpeningArchivedChat = false;
  setTimeout(function () { karereShowMainList(); }, 0);
  setTimeout(function () { karereSuppressChatOpen = false; }, 600);
}

function karereLeaveArchivedList() {
  var panel = null;
  try { panel = My.leftSettingPannel(); } catch (e) { panel = null; }
  karereNoteLeaveArchivedList();
  if (panel) {
    var buttons = panel.querySelectorAll('header button, header [role="button"]');
    for (var i = 0; i < buttons.length; i++) {
      if (buttons[i].id === 'karere_archived_back' || buttons[i].closest('#karere_archived_back')) continue;
      buttons[i].click();
      return;
    }
    panel.style.display = 'none';
  }
  karereShowMainList();
}

function karereEnsureArchivedBack() {
  if (karereArchivedBackAttempts >= 5) return;
  var panel = null;
  try { panel = My.leftSettingPannel(); } catch (e) { return; }
  if (!panel || panel.style.display === 'none') return;
  if (!panel.querySelector('[role="grid"]')) return;
  try {
    if (My.chatList() && My.chatList().style.transform == 'translateX(-100%)' && My.mainDiv()) return;
  } catch (e) { /* safe */ }
  var header = panel.querySelector('header');
  if (!header || header.querySelector('#karere_archived_back')) return;
  if (header.querySelector('button, [role="button"]')) return;
  karereArchivedBackAttempts++;
  if (!document.getElementById('karere-back-button-css'))
    addCss(".back_button span { display:block; height: 100%; width: 100%;}.back_button {  z-index:200; width:37px; height:45px; } html[dir] .back_button { border-radius:50%; } html[dir=ltr] .back_button { right:11px } html[dir=rtl] .back_button { left:11px } .back_button { color:inherit } .back_button path { fill:currentColor; fill-opacity:1 } .svg_back { transform: rotate(90deg); height: 100%;}", 'karere-back-button-css');
  var btn = document.createElement('div');
  btn.className = 'back_button';
  btn.id = 'karere_archived_back';
  btn.addEventListener('click', function (ev) {
    if (ev.stopPropagation) ev.stopPropagation();
    karereLeaveArchivedList();
  });
  btn.innerHTML = "<span data-icon='left'><svg class='svg_back' xmlns='http://www.w3.org/2000/svg' viewBox='0 0 21 21' width='21' height='21'><path fill='currentColor' fill-opacity='1' d='M4.8 6.1l5.7 5.7 5.7-5.7 1.6 1.6-7.3 7.2-7.3-7.2 1.6-1.6z'></path></svg></span>";
  header.prepend(btn);
}

  function addCss(cssString, cssId) {
      var head = document.getElementsByTagName('head')[0];
      var newCss = document.createElement('style');
      newCss.type = "text/css";
      if (cssId) newCss.id = cssId;
      newCss.innerHTML = cssString;
      head.appendChild(newCss);
  }
  
  
// Listeners to startup APP
window.addEventListener("load", function(event) {
    console.log("Loaded");
    main();
});

document.addEventListener('readystatechange', event => {
    if (event.target.readyState === "complete") {
        console.log("Completed");
    }
});


//----------------------------------------------------------------------------
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//   SECTION11:  Request Desktop Notification permission, on load
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//----------------------------------------------------------------------------
Notification.requestPermission();

//-----------------------------------------------------------------------
//                     End of main thing
//-----------------------------------------------------------------------

//----------------------------------------------------------------------------
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//   SECTION12:  Detect Audio évents to trigger Notifications
//                to detect audio notifications
//!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
//----------------------------------------------------------------------------
(function() {
  if (window.__my_audio_hook_installed) return;
  window.__my_audio_hook_installed = true;

  function logAudioEvent(info) {
    try {
      console.log("[DbgAud] " + info);
    } catch (e) { /* safe */ }
  }

  // 1) Intercepter constructeur Audio (alias de HTMLAudioElement)
  try {
    const OrigAudio = window.Audio;
    window.Audio = function(src) {
      const a = new OrigAudio(src);
      // attach listeners to catch play
      a.addEventListener('play', function(){ logAudioEvent((a.currentSrc || a.src || "")); }, {passive:true});
      a.addEventListener('playing', function(){ logAudioEvent((a.currentSrc || a.src || "")); }, {passive:true});
      return a;
    };
    // preserve prototype / static props
    window.Audio.prototype = OrigAudio.prototype;
    Object.getOwnPropertyNames(OrigAudio).forEach(function(k){
      try { if (!(k in window.Audio)) window.Audio[k] = OrigAudio[k]; } catch(e){}
    });
  } catch(e) {}

  // 2) Intercepter HTMLAudioElement / HTMLMediaElement.play
  try {
    const mp = HTMLMediaElement && HTMLMediaElement.prototype;
    if (mp && !mp.__play_hooked__) {
      const origPlay = mp.play;
      mp.__play_hooked__ = true;
      mp.play = function() {
        try {
          const src = this.currentSrc || this.src || "";
          logAudioEvent( src);
        } catch(e){}
        return origPlay.apply(this, arguments);
      }
    }
  } catch(e){}

})();
