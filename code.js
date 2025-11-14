figma.showUI(__html__, { width: 420, height: 520 });

function sendLog(msg) {
  figma.ui.postMessage({ type: "log", message: msg });
}

function fetchJSON(url, token, callback) {
  fetch(url, {
    headers: { "X-Figma-Token": token }
  })
    .then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    })
    .then(function (data) {
      callback(null, data);
    })
    .catch(function (err) {
      callback(err, null);
    });
}

figma.ui.onmessage = function (msg) {
  sendLog("📩 Received message: " + msg.type);

  if (msg.type === "loadComponents") {
    if (!msg.token || !msg.teamKey) {
      figma.notify("Please fill token and library key");
      sendLog("❌ Missing token or key");
      return;
    }

    var url = "https://api.figma.com/v1/files/" + msg.teamKey + "/components";
    sendLog("Fetching: " + url);

    fetchJSON(url, msg.token, function (err, data) {
      if (err) {
        figma.notify("Fetch error");
        sendLog("❌ " + err);
        return;
      }
    
    // 假设 data.meta.components 是已加载的数组（如从 API 或文件中获取）
    const finalFilteredComponents = data.meta.components.filter(component => 
    // 原有逻辑：containingComponentSet.name 包含 /table-cell
        (component.containing_frame && 
        component.containing_frame.containingComponentSet && 
        component.containing_frame.containingComponentSet.name && 
        component.containing_frame.containingComponentSet.name.toLowerCase().includes("/table-cell")) && 
        // 新增逻辑：不包含 header 且 name 为 状态=默认
        (!component.containing_frame.containingComponentSet.name.toLowerCase().includes("header") && 
        component.name === "状态=默认")
    );


    // 方式1：打印完整过滤后的组件对象数组
    console.log("过滤后包含 /table-cell的组件对象：", finalFilteredComponents);


      var comps = [];
      if (finalFilteredComponents && finalFilteredComponents.length > 0) {
        for (var id in finalFilteredComponents) {
          var c = finalFilteredComponents[id];
          var tableComponentName = c.containing_frame.containingComponentSet.name.split('/').pop();
         comps.push({ name: tableComponentName, key: c.key });
          
        }
      }

      sendLog("✅ Found " + comps.length + " components");
      figma.ui.postMessage({ type: "componentsLoaded", components: comps });
    });
  }
};
