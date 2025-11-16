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

let headerComponentKey = null;

figma.ui.onmessage = function (msg) {
  sendLog("📩 Received message: " + msg.type);

  // 安全存储：获取多个键
  if (msg.type === "storageGet" && Array.isArray(msg.keys)) {
    (async () => {
      const values = {};
      for (const key of msg.keys) {
        try {
          values[key] = await figma.clientStorage.getAsync(key);
        } catch (e) {
          values[key] = undefined;
        }
      }
      figma.ui.postMessage({ type: "storageValues", requestId: msg.requestId, values });
    })();
    return;
  }

  // 安全存储：设置多个键
  if (msg.type === "storageSet" && Array.isArray(msg.items)) {
    (async () => {
      for (const it of msg.items) {
        try {
          await figma.clientStorage.setAsync(it.key, it.value);
        } catch (e) {
          // ignore
        }
      }
    })();
    return;
  }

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

      // 记录表头组件 key：componentSet 名称包含 "header" 且组件名称为 "状态=简约"
      try {
        const headerComp = (data.meta.components || []).find(component =>
          component.containing_frame &&
          component.containing_frame.containingComponentSet &&
          component.containing_frame.containingComponentSet.name &&
          component.containing_frame.containingComponentSet.name.toLowerCase().includes("header") &&
          component.name === "状态=简约"
        );
        headerComponentKey = headerComp ? headerComp.key : null;
        if (headerComponentKey) {
          sendLog("✅ Header component detected");
          // 发送详细信息到 UI 端，便于校验
          try {
            const info = {
              name: headerComp.name,
              key: headerComp.key,
              setName: headerComp.containing_frame && headerComp.containing_frame.containingComponentSet ? headerComp.containing_frame.containingComponentSet.name : undefined,
              description: headerComp.description,
            };
            figma.ui.postMessage({ type: "headerComponentInfo", header: info });
          } catch (_) {}
        } else {
          sendLog("⚠️ No header component matched (状态=简约 under 'header')");
          figma.ui.postMessage({ type: "headerComponentInfo", header: null });
        }
      } catch (e) {
        headerComponentKey = null;
        sendLog("⚠️ Failed to detect header component: " + e);
        figma.ui.postMessage({ type: "headerComponentInfo", header: null, error: String(e) });
      }

      sendLog("✅ Found " + comps.length + " components");
      figma.ui.postMessage({ type: "componentsLoaded", components: comps });
    });
  }

  // 在画布上插入表头：横向自动布局，默认每项宽度 160px
  if (msg.type === "insertHeaderComponents" && Array.isArray(msg.tokens)) {
    (async () => {
      if (!headerComponentKey) {
        figma.notify("未找到表头组件（状态=简约 / header）");
        return;
      }

      // 创建横向自动布局的容器
      const frame = figma.createFrame();
      frame.name = "表头";
      frame.layoutMode = "HORIZONTAL";
      frame.primaryAxisSizingMode = "AUTO";
      frame.counterAxisSizingMode = "AUTO";
      frame.itemSpacing = 0;
      frame.paddingLeft = 0;
      frame.paddingRight = 0;
      frame.paddingTop = 0;
      frame.paddingBottom = 0;

      // 放置到视口中心附近
      const center = figma.viewport.center;
      frame.x = Math.round(center.x);
      frame.y = Math.round(center.y);
      figma.currentPage.appendChild(frame);

      // 导入表头组件并为每个 token 创建一个实例
      let component;
      try {
        component = await figma.importComponentByKeyAsync(headerComponentKey);
      } catch (e) {
        figma.notify("导入表头组件失败");
        sendLog("❌ importComponentByKeyAsync failed: " + e);
        return;
      }

      for (const token of msg.tokens) {
        const inst = component.createInstance();
        frame.appendChild(inst);
        // 固定宽度 160px，保持高度不变
        try {
          inst.resize(160, inst.height);
        } catch (_) {}

        // 尝试写入文本（若组件内存在文本节点）
        try {
          const textNodes = inst.findAll(n => n.type === "TEXT");
          for (const t of textNodes) {
            const fn = t.fontName;
            if (fn && fn !== figma.mixed) {
              await figma.loadFontAsync(fn);
              t.characters = String(token);
              break; // 仅写入第一个文本节点
            }
          }
        } catch (e) {
          // 字体加载或覆盖失败则忽略
        }
      }

      figma.notify("已插入表头（" + msg.tokens.length + " 项）");
    })();
    return;
  }
};
