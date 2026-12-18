(function () {
  var root = document.getElementById("grounded-chat");
  if (!root) return;
  var d = root.dataset;
  var KEY = "grounded-chat:conversation";
  var conversationId = null;
  try { conversationId = sessionStorage.getItem(KEY); } catch (e) {}

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text; // text only: replies are never inserted as HTML
    return n;
  }

  var launch = el("button", "gc-launch", d.open);
  launch.type = "button";
  var panel = el("div", "gc-panel");
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", d.title);
  var head = el("div", "gc-head");
  head.appendChild(el("strong", "", d.title));
  var close = el("button", "", "×");
  close.type = "button";
  close.setAttribute("aria-label", d.close);
  head.appendChild(close);
  var log = el("div", "gc-log");
  log.setAttribute("aria-live", "polite");
  var form = el("form");
  var input = el("input");
  input.maxLength = 1000;
  input.placeholder = d.placeholder;
  input.setAttribute("aria-label", d.placeholder);
  var send = el("button", "", d.send);
  send.type = "submit";
  form.appendChild(input);
  form.appendChild(send);
  panel.appendChild(head);
  panel.appendChild(log);
  panel.appendChild(form);
  root.appendChild(launch);
  root.appendChild(panel);

  function add(role, text) {
    log.appendChild(el("div", "gc-msg gc-" + role, text));
    log.scrollTop = log.scrollHeight;
  }
  launch.addEventListener("click", function () { panel.hidden = false; launch.hidden = true; input.focus(); });
  close.addEventListener("click", function () { panel.hidden = true; launch.hidden = false; });

  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var text = input.value.trim();
    if (!text) return;
    input.value = "";
    add("shopper", text);
    send.disabled = true;
    fetch(d.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: text, conversationId: conversationId }),
    })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (data.conversationId) {
          conversationId = data.conversationId;
          try { sessionStorage.setItem(KEY, conversationId); } catch (e) {}
        }
        add("agent", data.reply || data.error || d.error);
      })
      .catch(function () { add("agent", d.error); })
      .finally(function () { send.disabled = false; input.focus(); });
  });
})();
