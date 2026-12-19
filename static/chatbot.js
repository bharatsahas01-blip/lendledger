'use strict';
(() => {
  if (document.getElementById('llAssistant')) return;
  const style = document.createElement('style');
  style.textContent = '';
  const panel = document.createElement('section');
  panel.id = 'llAssistant';
  panel.className = 'll-assistant';
  panel.setAttribute('aria-label', 'LendLedger AI assistant');
  panel.innerHTML = `
    <button class="ll-assistant-launch" type="button" aria-expanded="false" aria-controls="llAssistantPanel" title="Open LendLedger assistant">✦</button>
    <div class="ll-assistant-panel" id="llAssistantPanel" hidden>
      <header><div><strong>LendLedger Assistant</strong><small>AI help · Your ledger stays private</small></div><button type="button" class="ll-assistant-close" aria-label="Close assistant">×</button></header>
      <div class="ll-assistant-messages" aria-live="polite"><div class="ll-assistant-welcome">Hi! I can help explain app features, lending concepts and calculations. I cannot see or change your ledger.</div></div>
      <form class="ll-assistant-form"><textarea rows="2" maxlength="3000" placeholder="Ask a question…" required></textarea><button type="submit">Send</button></form>
      <div class="ll-assistant-note">AI responses can be wrong. Verify important financial decisions.</div>
    </div>`;
  document.body.appendChild(panel);
  const launch=panel.querySelector('.ll-assistant-launch'), box=panel.querySelector('.ll-assistant-panel');
  const messages=panel.querySelector('.ll-assistant-messages'), form=panel.querySelector('form'), input=form.querySelector('textarea'), send=form.querySelector('button[type=submit]');
  const history=[];
  const add=(text,role)=>{const el=document.createElement('div');el.className='ll-assistant-message '+role;el.textContent=text;messages.appendChild(el);messages.scrollTop=messages.scrollHeight;return el;};
  const toggle=open=>{box.hidden=!open;launch.setAttribute('aria-expanded',String(open));if(open)input.focus();};
  launch.addEventListener('click',()=>toggle(box.hidden));
  panel.querySelector('.ll-assistant-close').addEventListener('click',()=>toggle(false));
  form.addEventListener('submit',async e=>{
    e.preventDefault();const text=input.value.trim();if(!text||send.disabled)return;
    history.push({role:'user',content:text});add(text,'user');input.value='';send.disabled=true;send.textContent='…';
    const pending=add('Thinking…','assistant pending');
    try{
      const response=await fetch('/api/assistant/chat',{method:'POST',headers:{'Content-Type':'application/json','X-App':'lendledger'},body:JSON.stringify({messages:history.slice(-12)})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.error||'Assistant request failed.');
      pending.textContent=data.reply;pending.classList.remove('pending');history.push({role:'assistant',content:data.reply});
    }catch(err){pending.textContent=err.message;pending.classList.add('error');history.pop();}
    finally{send.disabled=false;send.textContent='Send';input.focus();}
  });
})();
