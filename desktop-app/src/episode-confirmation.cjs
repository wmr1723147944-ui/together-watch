'use strict';
// Owned by the room, not by the page being inspected. Page reloads and
// repeated "ready" signals must not extend either deadline.
function episodeConfirmation(onExpiry,{now=Date.now,after=setTimeout,stop=clearTimeout}={}) {
    let current=null, timer=null, due=0;
    function clear(){stop(timer);timer=null;current=null;}
    function check(request){
        if(!request || current!==request)return false;
        if(now()<due)return true;
        clear();onExpiry(request);return false;
    }
    function arm(request,deadline){
        stop(timer);due=deadline;
        timer=after(()=>{if(current===request)check(request);},Math.max(0,due-now()));
    }
    function start(request){clear();current=request;if(request)arm(request,now()+45000);}
    function ready(request){if(check(request))arm(request,Math.min(due,now()+20000));}
    return {start,ready,check,clear};
}
module.exports={episodeConfirmation};
