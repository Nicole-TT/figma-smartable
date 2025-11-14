function log(msg) {
  var el = document.getElementById("log");
  el.innerHTML += msg + "<br/>";
  el.scrollTop = el.scrollHeight;
}

document.getElementById("load").onclick = function () {
  var token = document.getElementById("token").value.trim();
  var key = document.getElementById("teamKey").value.trim();
  console.log(token, key);
  log("➡️ Sending message to code.js ...");
  parent.postMessage(
    { pluginMessage: { type: "loadComponents", token: token, teamKey: key } },
    "*"
  );
};

// 接收主线程消息
onmessage = function (event) {
  var msg = event.data.pluginMessage;
  if (!msg) return;

  if (msg.type === "log") log("🟢 " + msg.message);

  if (msg.type === "componentsLoaded") {
    var list = document.getElementById("componentList");
    list.innerHTML = "";
    if (!msg.components.length) {
      list.innerHTML = "<p>No components found</p>";
    } else {
      msg.components.forEach(function (c) {
        var div = document.createElement("div");
        div.className = "component-item";
        div.textContent = c.name + " (" + c.key + ")";
        list.appendChild(div);
      });
    }
  }
};

log("UI ready.");
