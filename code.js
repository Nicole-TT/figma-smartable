figma.showUI(__html__, { width: 640, height: 520 });
figma.ui.onmessage = msg => {
  if (msg.type === 'update-canvas') {
    const outputText = msg.data.text; // 假设 Dify 返回了 text 字段

    // 创建一个文本节点
    const textNode = figma.createText();
    
    // 加载字体
    figma.loadFontAsync({ family: "Inter", style: "Regular" }).then(() => {
      textNode.characters = String(outputText);
      figma.viewport.scrollAndZoomIntoView([textNode]);
    });
  }
};


// 🔧 插件版本标记：props-keys-v1（用于确认最新代码是否加载）
// 默认静音非关键日志，因此版本标记不输出到UI
// sendLog("🔧 插件版本标记：props-keys-v1");

// 日志过滤设置：默认仅保留严重错误(❌)与关键成功(✅)
const LOG_SETTINGS = { verbose: false, showWarn: false };
function shouldLog(msg) {
  const s = String(msg || "").trim();
  if (LOG_SETTINGS.verbose) return true;
  const first = s.charAt(0);
  if (first === "❌" || first === "✅") return true;
  if (first === "⚠️") return LOG_SETTINGS.showWarn;
  // 其他提示（🔧、🔎、📦、📩等）默认静音
  return false;
}
function sendLog(msg) {
  if (!shouldLog(msg)) return;
  figma.ui.postMessage({ type: "log", message: msg });
}
function clearUILogs() {
  try { figma.ui.postMessage({ type: "logReset" }); } catch (_) {}
}

// 全局变量，用于存储组件列表和表头位置
let comps = [];
let compsBySetName = {}; // 记录每个 tableComponentName 下的全部组件变体
let lastHeaderY = null;
let lastHeaderHeight = null;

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
          sendLog(`❌ 获取存储失败: ${e}`);
          values[key] = undefined;
        }
      }
      figma.ui.postMessage({ type: "storageValues", requestId: msg.requestId, values });
    })();
    return;
  }

  // 安全存储：设置键值（兼容数组格式和对象格式）
  if (msg.type === "storageSet") {
    (async () => {
      try {
        if (Array.isArray(msg.items)) {
          for (const it of msg.items) {
            try {
              await figma.clientStorage.setAsync(it.key, it.value);
            } catch (_) {}
          }
        } else if (msg.items && typeof msg.items === 'object') {
          for (const key of Object.keys(msg.items)) {
            try {
              await figma.clientStorage.setAsync(key, msg.items[key]);
            } catch (_) {}
          }
        }
      } catch (e) {
        sendLog(`❌ 设置存储失败: ${e}`);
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
      // 组件集名称包含 /table-cell
      (component.containing_frame &&
       component.containing_frame.containingComponentSet &&
       component.containing_frame.containingComponentSet.name &&
       component.containing_frame.containingComponentSet.name.toLowerCase().includes("/table-cell")&&component.name.includes("状态=默认")) &&
      // 排除 header 集合与组件实例
      (!component.containing_frame.containingComponentSet.name.toLowerCase().includes("header") &&
       !component.masterComponent)
    );


    // 方式1：打印完整过滤后的组件对象数组
    console.log("过滤后包含 /table-cell的组件对象：", finalFilteredComponents);


      comps = []; // 使用全局变量（每个集合只保留一个选项名）
      compsBySetName = {}; // 重建集合到变体映射
      var nameMap = new Set(); // 用于跟踪已添加的组件集合名称
      if (finalFilteredComponents && finalFilteredComponents.length > 0) {
        for (var id in finalFilteredComponents) {
          var c = finalFilteredComponents[id];
          var tableComponentName = c.containing_frame.containingComponentSet.name.split('/').pop();
          // 记录该集合下的所有变体
          if (!compsBySetName[tableComponentName]) compsBySetName[tableComponentName] = [];
          compsBySetName[tableComponentName].push({ name: c.name, key: c.key, setName: tableComponentName });
          // UI 选项只添加集合名一次（相同集合名只取第一个）
          if (!nameMap.has(tableComponentName)) {
            nameMap.add(tableComponentName);
            comps.push({ name: tableComponentName, key: c.key });
          }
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
      try {
        figma.notify(`组件已加载成功（${comps.length} 项）`);
      } catch (_) {}
    });
  }

  // 在画布上插入表头：横向自动布局，默认每项宽度 160px
  if (msg.type === "insertHeaderComponents" && Array.isArray(msg.tokens)) {
    (async () => {
      if (!headerComponentKey) {
        figma.notify("未找到表头组件（状态=简约 / header）");
        return;
      }

      // 创建横向自动布局的容器作为本地组件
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

      // 若存在“操作”字段，则将主轴对齐设为最右侧
      try {
        const hasActionLabel = (msg.tokens || []).some(t => {
          const spec = parseFieldSpec(t);
          const l = (spec.label || "").toLowerCase();
          return l.includes("操作") || l.includes("action");
        });
        if (hasActionLabel) {
          // 容器级右对齐关闭，仅在实例级处理
        }
      } catch (_) {}

      // 放置到视口中心附近
      const center = figma.viewport.center;
      frame.x = Math.round(center.x);
      frame.y = Math.round(center.y);
      figma.currentPage.appendChild(frame);
      
      // 记录表头的位置和高度，供表体使用
      lastHeaderY = frame.y;
      lastHeaderHeight = frame.height;

      // 导入表头组件并为每个 token 创建一个实例
      let component;
      try {
        component = await figma.importComponentByKeyAsync(headerComponentKey);
      } catch (e) {
        figma.notify("导入表头组件失败");
        sendLog("❌ importComponentByKeyAsync failed: " + e);
        return;
      }

      // 先创建所有实例，计算最大高度
      const instances = [];
      let maxHeight = 0;
      
      for (const token of msg.tokens) {
        const inst = component.createInstance();
        instances.push(inst);
        frame.appendChild(inst);
        // 固定宽度 160px，记录原始高度
        try {
          inst.resize(160, inst.height);
          maxHeight = Math.max(maxHeight, inst.height);
        } catch (_) {}
        
        // 尝试写入文本（若组件内存在文本节点）
        try {
          const spec = parseFieldSpec(token);
          const labelLower = (spec.label || "").toLowerCase();
          const textNodes = inst.findAll(n => n.type === "TEXT");
          for (const t of textNodes) {
            const fn = t.fontName;
            if (fn && fn !== figma.mixed) {
              await figma.loadFontAsync(fn);
              // 表头文案仅取冒号前部分
              t.characters = spec.label;
                if (labelLower.includes("操作") || labelLower.includes("action")) {
                  // 实例级：将该表头实例容器设置为主轴右对齐
                  try { inst.primaryAxisAlignItems = "MAX"; } catch (_) {}
                  try { inst.layoutAlign = 'MIN'; } catch (_) {}
                  try { t.textAlignHorizontal = "RIGHT"; } catch (_) {}
                  try { t.textAlignVertical = "TOP"; } catch (_) {}
                  // 定位名为“/table-cell 单元格/header”的容器并设为主轴右对齐
                  try {
                    const targets = inst.findAll(n => (
                      (n.type === "FRAME" || n.type === "COMPONENT" || n.type === "INSTANCE") &&
                      String(n.name || "").toLowerCase().includes("header") &&
                      n.layoutMode && n.layoutMode !== "NONE"
                    ));
                    if (targets && targets.length > 0) {
                      for (const target of targets) {
                        try { target.primaryAxisAlignItems = "MAX"; } catch (_) {}
                      }
                    }
                  } catch (_) {}
                  // 实例级右对齐：将最近的自动布局父容器主轴设为 MAX，并尝试让文本容器填充（layoutGrow）
                  try {
                    // 找到 t 的最近自动布局父容器
                    let p = t.parent;
                    while (p && (!p.layoutMode || p.layoutMode === "NONE")) {
                      p = p.parent;
                    }
                    if (p && p.layoutMode && p.layoutMode !== "NONE") {
                      try { p.primaryAxisAlignItems = "MAX"; } catch (_) {}
                      // 不扩展主轴宽度，避免填充容器
                      try { t.layoutGrow = 0; } catch (_) {}
                      try { t.parent && (t.parent.layoutGrow = 0); } catch (_) {}
                    }
                  } catch (_) {}
                }
              break; // 仅写入第一个文本节点
            }
          }
        } catch (e) {
          // 字体加载或覆盖失败则忽略
        }
      }
      
      // 设置容器的counterAxisAlignItems为MIN，子项通过 layoutAlign=STRETCH 适应行高
      frame.counterAxisAlignItems = "MIN";
      
      // 将所有实例高度设置为最大高度
      instances.forEach(inst => {
        try {
          inst.resize(160, maxHeight);
        } catch (_) {}
      });

      figma.notify("已插入表头（" + msg.tokens.length + " 项）");
    })();
    return;
  }

  // 生成完整表格：垂直自动布局容器，包含表头和多个表体组件
  if (msg.type === "generateInstanceTable" || msg.type === "generateAllComponents") {
    async function generateTable() {
       // 生成前清空UI日志，避免旧日志干扰
       clearUILogs();
       const { tokens, rowCount = 20, isToggleViewOn = false, selectedOptions = [] } = msg;
       
       if (!Array.isArray(tokens) || tokens.length === 0) {
         figma.notify("请提供有效的字段列表");
         return;
       }
       
       if (!headerComponentKey) {
         figma.notify("未找到表头组件（状态=简约 / header）");
         return;
       }
       
       // 创建垂直自动布局的表格容器 - 使用普通框架而非组件
       const tableContainer = figma.createFrame();
       tableContainer.name = "表格";
       tableContainer.layoutMode = "VERTICAL";
       tableContainer.primaryAxisSizingMode = "AUTO";
       tableContainer.counterAxisSizingMode = "AUTO";
       tableContainer.itemSpacing = 0;
       tableContainer.paddingLeft = 0;
       tableContainer.paddingRight = 0;
       tableContainer.paddingTop = 0;
       tableContainer.paddingBottom = 0;
       
       // 放置到视口中心
       const center = figma.viewport.center;
       tableContainer.x = Math.round(center.x);
       tableContainer.y = Math.round(center.y);
       
       // 1. 创建表头框架
       const headerFrame = figma.createFrame();
       headerFrame.name = "表头";
       headerFrame.layoutMode = "HORIZONTAL";
       headerFrame.primaryAxisSizingMode = "AUTO";
       headerFrame.counterAxisSizingMode = "AUTO";
       headerFrame.itemSpacing = 0;
       headerFrame.paddingLeft = 0;
       headerFrame.paddingRight = 0;
       headerFrame.paddingTop = 0;
       headerFrame.paddingBottom = 0;
       
       // 若存在“操作”字段，则将主轴对齐设为最右侧
       try {
         const hasActionLabel = (tokens || []).some(t => {
           const spec = parseFieldSpec(t);
           const l = (spec.label || "").toLowerCase();
           return l.includes("操作") || l.includes("action");
         });
        if (hasActionLabel) {
          // 容器级右对齐关闭，仅保留实例级处理
        }
       } catch (_) {}
       
       // 设置counterAxisAlignItems为MIN，子项通过 layoutAlign=STRETCH 适应行高
       headerFrame.counterAxisAlignItems = "MIN";
       
       try {
         const headerComponent = await figma.importComponentByKeyAsync(headerComponentKey);
         
         // 先创建所有表头实例，计算最大高度
         const headerInstances = [];
         let maxHeaderHeight = 0;
         
         // 第一遍：创建所有实例并写入文本
         for (const token of tokens) {
           try {
             const inst = headerComponent.createInstance();
             headerInstances.push(inst);
             headerFrame.appendChild(inst);
             
            // 写入表头文本，并在“操作”字段时将对齐设置为 top-right
            const spec = parseFieldSpec(token);
            const labelLower = (spec.label || "").toLowerCase();
            // 保持实例绑定：不再 detachInstance，直接在实例级设置对齐
            const targetNode = inst;
            const textNodes = targetNode.findAll(n => n.type === "TEXT");
            for (const t of textNodes) {
              const fn = t.fontName;
              if (fn && fn !== figma.mixed) {
                await figma.loadFontAsync(fn);
                // 表头文案仅取冒号前部分
                t.characters = spec.label;
                if (labelLower.includes("操作") || labelLower.includes("action")) {
                  // 主轴对齐为右端，保证按钮等子项靠右排布
                  try { targetNode.primaryAxisAlignItems = "MAX"; } catch (_) {}
                  // 子项靠右的核心属性：实例级 layoutAlign = "MAX"
                  try { targetNode.layoutAlign = "MAX"; } catch (_) {}
                  // 不扩展主轴宽度，避免填充容器
                  try { targetNode.layoutGrow = 0; } catch (_) {}
                  // 文本右对齐（视觉一致性）
                  try { t.textAlignHorizontal = "RIGHT"; } catch (_) {}
                  try { t.textAlignVertical = "TOP"; } catch (_) {}
                }
                break;
              }
            }
           } catch (e) {
             sendLog(`❌ 处理表头项失败: ${e}`);
           }
         }
         
         // 第二遍：计算所有实例的最大高度
         for (const inst of headerInstances) {
           try {
             inst.resize(160, inst.height); // 先恢复原始高度，确保准确计算
             maxHeaderHeight = Math.max(maxHeaderHeight, inst.height);
           } catch (e) {
             sendLog(`❌ 计算表头实例高度失败: ${e}`);
           }
         }
         
         // 第三遍：将所有表头实例高度统一设置为最大高度
         for (const inst of headerInstances) {
           try {
             inst.resize(160, maxHeaderHeight);
           } catch (e) {
             sendLog(`❌ 调整表头实例高度失败: ${e}`);
           }
         }
      } catch (e) {
        sendLog(`❌ 导入表头组件失败: ${e}`);
        figma.notify("生成表格失败：无法导入表头组件");
        return;
      }
       
       tableContainer.appendChild(headerFrame);
       
       // 2. 创建多行表体
       for (let rowIndex = 0; rowIndex < rowCount; rowIndex++) {
         const bodyFrame = figma.createFrame();
         // 存储当前行的所有实例，用于计算最大高度
         const instances = [];
         let maxHeight = 0;
         bodyFrame.name = `表体行${rowIndex + 1}`;
         bodyFrame.layoutMode = "HORIZONTAL";
         bodyFrame.primaryAxisSizingMode = "AUTO";
         bodyFrame.counterAxisSizingMode = "AUTO";
         bodyFrame.itemSpacing = 0;
         bodyFrame.paddingLeft = 0;
         bodyFrame.paddingRight = 0;
         bodyFrame.paddingTop = 0;
         bodyFrame.paddingBottom = 0;
         
         // 设置counterAxisAlignItems为MIN，子项通过 layoutAlign=STRETCH 适应行高
         bodyFrame.counterAxisAlignItems = "MIN";
         
         // 第一遍：遍历每个字段创建表体细胞并写入文本
         for (let i = 0; i < tokens.length; i++) {
           const token = tokens[i];
           let componentKey = null;
           
           // 调整优先级：在列表视图下，优先使用用户选择的组件
    if (isToggleViewOn && Array.isArray(selectedOptions) && selectedOptions[i]) {
      const selectedName = selectedOptions[i];
      
      // 特殊处理action组件：如果用户选择了action，需要根据数量规则选择正确的变体
      if (selectedName.toLowerCase() === "action" || selectedName.toLowerCase().includes("action")) {
        // 解析token获取括号数量
        const spec = parseFieldSpec(token);
        const bracketCount = Array.isArray(spec.fixedValues) ? spec.fixedValues.length : 0;
        
        // 先查找action集合中的组件
        const variants = compsBySetName && compsBySetName["action"] ? compsBySetName["action"] : [];
        
        // 根据括号数量选择正确的变体
        let selectedComponent = null;
        if (bracketCount > 0) {
          // 精确匹配数量
          selectedComponent = variants.find(v => /数量\s*=\s*\d+/.test(v.name) && Number((v.name.match(/数量\s*=\s*(\d+)/)||[])[1]) === bracketCount);
          // 如果数量大于3，尝试匹配"数量=3+"
          if (!selectedComponent && bracketCount > 3) {
            selectedComponent = variants.find(v => /数量\s*=\s*3\+/.test(v.name));
          }
        }
        
        // 如果没有找到匹配数量的变体，回退到普通查找
        if (!selectedComponent) {
          selectedComponent = comps.find(comp => comp.name === selectedName || 
            (comp.name.toLowerCase().includes("action") && selectedName.toLowerCase().includes("action")));
        }
        
        if (selectedComponent) {
          componentKey = selectedComponent.key;
        }
      } else {
        // 非action组件的普通处理
        const selectedComponent = comps.find(comp => comp.name === selectedName);
        if (selectedComponent) {
          componentKey = selectedComponent.key;
        }
      }
    }
           
           // 如果用户没有选择或选择无效，则使用自动选择逻辑
           if (!componentKey) {
             const auto = selectComponentForToken(token);
             if (auto && auto.key) {
               componentKey = auto.key;
             } else if (comps && comps.length > 0) {
               componentKey = comps[0].key;
             }
           }
           
           if (!componentKey) {
             sendLog(`⚠️ 无法找到合适的组件，跳过字段: ${token}`);
             continue;
           }
           
           try {
              const component = await figma.importComponentByKeyAsync(componentKey);
              const inst = component.createInstance();
              // 临时存储实例，稍后统一处理高度
              instances.push(inst);
              bodyFrame.appendChild(inst);
              // 让单元格在交叉轴（高度）填充容器
              try { inst.layoutAlign = 'STRETCH'; } catch (_) {}
                
              // 写入单元格文本（支持“操作”按顺序填充多个文本）
              const textNodes = inst.findAll(n => n.type === "TEXT");
              const texts = generateCellTexts(token, rowIndex, (typeof selectedName !== 'undefined' ? selectedName : null));
              for (let idx = 0; idx < textNodes.length && idx < texts.length; idx++) {
                const t = textNodes[idx];
                const fn = t.fontName;
                if (fn && fn !== figma.mixed) {
                  await figma.loadFontAsync(fn);
                  t.characters = texts[idx];
                }
              }
            } catch (e) {
              sendLog(`❌ 导入组件或处理表体项失败: ${e}`);
            }
        }
        
        // 第二遍：计算所有实例的最大高度
        for (const inst of instances) {
          try {
            inst.resize(160, inst.height); // 先恢复原始高度，确保准确计算
            maxHeight = Math.max(maxHeight, inst.height);
          } catch (e) {
            sendLog(`❌ 计算表体实例高度失败: ${e}`);
          }
        }
        
        // 第三遍：将所有表体实例高度统一设置为最大高度，并确保真正实现fill效果
        for (const inst of instances) {
          try {
            // 不仅调整高度为最大高度，还要确保组件内部也能适应
            inst.resize(160, maxHeight);
            // 同时保证填充容器设置生效
            try { inst.layoutAlign = 'STRETCH'; } catch (_) {}
            
            // 尝试设置实例内部的布局属性，如果它本身是一个框架
            if (inst.type === 'FRAME' || inst.type === 'COMPONENT') {
              inst.counterAxisAlignItems = 'FILL';
            }
            
            // 递归处理实例内部的子元素，确保它们也能适应高度
            inst.findAll(n => n.type === 'FRAME' || n.type === 'COMPONENT').forEach(child => {
              try {
                child.counterAxisAlignItems = 'FILL';
              } catch (_) {}
            });
          } catch (e) {
            sendLog(`❌ 调整表体实例高度失败: ${e}`);
          }
        }
        
        tableContainer.appendChild(bodyFrame);
       
       figma.currentPage.appendChild(tableContainer);
       figma.notify(`已生成表格（${rowCount} 行数据）`);
     }
     generateTable();
     return;
   }
  
  // 一次性生成表头组件、表体组件和组合表格
  if (msg.type === "generateAllComponents") {
    (async () => {
      const { tokens, rowCount = 20, isToggleViewOn = false, selectedOptions = [] } = msg;
      
      if (!Array.isArray(tokens) || tokens.length === 0) {
        figma.notify("请提供有效的字段列表");
        return;
      }
      
      if (!headerComponentKey) {
        figma.notify("未找到表头组件（状态=简约 / header）");
        return;
      }
      
      if (!comps || comps.length === 0) {
        figma.notify("未找到可用的表体组件");
        return;
      }
      
      // 放置到视口中心
      const center = figma.viewport.center;
      
      // 1. 生成表头组件
      const headerComponent = figma.createComponent();
      headerComponent.name = "表头组件";
      headerComponent.layoutMode = "HORIZONTAL";
      headerComponent.primaryAxisSizingMode = "AUTO";
      headerComponent.counterAxisSizingMode = "AUTO";
      headerComponent.itemSpacing = 0;
      headerComponent.paddingLeft = 0;
      headerComponent.paddingRight = 0;
      headerComponent.paddingTop = 0;
      headerComponent.paddingBottom = 0;
      headerComponent.x = Math.round(center.x - 200);
      headerComponent.y = Math.round(center.y);
      
      // 若存在“操作”字段，则将主轴对齐设为最右侧
      try {
         const hasActionLabel = (tokens || []).some(t => {
           const spec = parseFieldSpec(t);
           const l = (spec.label || "").toLowerCase();
           return l.includes("操作") || l.includes("action");
         });
        if (hasActionLabel) {
          // 容器级右对齐关闭，仅保留实例级处理
        }
      } catch (_) {}
      
      try {
        const headerTemplate = await figma.importComponentByKeyAsync(headerComponentKey);
        
        // 先创建所有表头实例，计算最大高度
        const headerInstances = [];
        let maxHeaderHeight = 0;
        
        for (const token of tokens) {
          const inst = headerTemplate.createInstance();
          headerInstances.push(inst);
          headerComponent.appendChild(inst);
          
          try {
            inst.resize(160, inst.height);
            maxHeaderHeight = Math.max(maxHeaderHeight, inst.height);
             
            // 写入表头文本，并在“操作”字段时将对齐设置为 top-right
            const spec = parseFieldSpec(token);
            const labelLower = (spec.label || "").toLowerCase();
            // 保持实例绑定：不再 detachInstance，直接在实例级设置对齐
            const targetNode = inst;
            const textNodes = targetNode.findAll(n => n.type === "TEXT");
            for (const t of textNodes) {
              const fn = t.fontName;
              if (fn && fn !== figma.mixed) {
                await figma.loadFontAsync(fn);
                // 表头文案仅取冒号或括号前部分
                t.characters = spec.label;
                if (labelLower.includes("操作") || labelLower.includes("action")) {
                  // 主轴对齐为右端，保证按钮等子项靠右排布
                  try { targetNode.primaryAxisAlignItems = "MAX"; } catch (_) {}
                  // 子项靠右的核心属性：实例级 layoutAlign = "MAX"
                  try { targetNode.layoutAlign = "MAX"; } catch (_) {}
                  // 不扩展主轴宽度，避免填充容器
                  try { targetNode.layoutGrow = 0; } catch (_) {}
                  // 文本右对齐（视觉一致性）
                  try { t.textAlignHorizontal = "RIGHT"; } catch (_) {}
                  try { t.textAlignVertical = "TOP"; } catch (_) {}
                }
                break;
              }
            }
          } catch (e) {
            sendLog(`❌ 处理表头组件项失败: ${e}`);
          }
        }
        
        // 设置容器的counterAxisAlignItems为MIN，子项通过 layoutAlign=STRETCH 适应行高
        headerComponent.counterAxisAlignItems = "MIN";
        
        // 将所有表头实例高度设置为最大高度
        headerInstances.forEach(inst => {
          try {
            inst.resize(160, maxHeaderHeight);
          } catch (e) {
            sendLog(`❌ 调整表头实例高度失败: ${e}`);
          }
        });
        
        figma.currentPage.appendChild(headerComponent);
        sendLog(`✅ 表头组件已生成`);
      } catch (e) {
        sendLog(`❌ 生成表头组件失败: ${e}`);
        figma.notify("生成表头组件失败");
      }
      
      // 2. 生成表体组件
      const bodyComponent = figma.createComponent();
      bodyComponent.name = "表体组件";
      bodyComponent.layoutMode = "HORIZONTAL";
      bodyComponent.primaryAxisSizingMode = "AUTO";
      bodyComponent.counterAxisSizingMode = "AUTO";
      bodyComponent.itemSpacing = 0;
      bodyComponent.paddingLeft = 0;
      bodyComponent.paddingRight = 0;
      bodyComponent.paddingTop = 0;
      bodyComponent.paddingBottom = 0;
      bodyComponent.x = Math.round(center.x - 200);
      bodyComponent.y = Math.round(center.y + 100);
      
      try {
        // 存储所有表体实例，用于计算最大高度
        const instances = [];
        let maxHeight = 0;
        
        // 遍历每个字段创建表体细胞
        for (let i = 0; i < tokens.length; i++) {
          const token = tokens[i];
          let componentKey = null;
          
          // 优先使用用户选择的组件，无论是否在列表视图中
          if (Array.isArray(selectedOptions) && selectedOptions[i]) {
            const selectedName = selectedOptions[i];
            
            // 特殊处理action组件：如果用户选择了action，需要根据数量规则选择正确的变体
            if (selectedName.toLowerCase() === "action" || selectedName.toLowerCase().includes("action")) {
              // 解析token获取括号数量
              const spec = parseFieldSpec(token);
              const bracketCount = Array.isArray(spec.fixedValues) ? spec.fixedValues.length : 0;
              
              // 先查找action集合中的组件
              const variants = compsBySetName && compsBySetName["action"] ? compsBySetName["action"] : [];
              
              // 根据括号数量选择正确的变体
              let selectedComponent = null;
              if (bracketCount > 0) {
                // 精确匹配数量
                selectedComponent = variants.find(v => /数量\s*=\s*\d+/.test(v.name) && Number((v.name.match(/数量\s*=\s*(\d+)/)||[])[1]) === bracketCount);
                // 如果数量大于3，尝试匹配"数量=3+"
                if (!selectedComponent && bracketCount > 3) {
                  selectedComponent = variants.find(v => /数量\s*=\s*3\+/.test(v.name));
                }
              }
              
              // 如果没有找到匹配数量的变体，回退到普通查找
              if (!selectedComponent) {
                selectedComponent = comps.find(comp => comp.name === selectedName || 
                  (comp.name.toLowerCase().includes("action") && selectedName.toLowerCase().includes("action")));
              }
              
              if (selectedComponent) {
                componentKey = selectedComponent.key;
              }
            } else {
              // 非action组件的普通处理
              const selectedComponent = comps.find(comp => comp.name === selectedName);
              if (selectedComponent) {
                componentKey = selectedComponent.key;
              }
            }
          }
          
          // 如果用户没有选择或选择无效，则使用自动选择逻辑
          if (!componentKey) {
            const auto = selectComponentForToken(token);
            if (auto && auto.key) {
              componentKey = auto.key;
            } else if (comps && comps.length > 0) {
              // 自动选择失败时，使用第一个可用组件
              componentKey = comps[0].key;
            }
          }
          
          if (!componentKey) continue;
          
          try {
                const component = await figma.importComponentByKeyAsync(componentKey);
                const inst = component.createInstance();
                // 临时存储实例，稍后统一处理高度
                instances.push(inst);
                bodyComponent.appendChild(inst);
                // 让单元格在交叉轴（高度）填充容器
                try { inst.layoutAlign = 'STRETCH'; } catch (_) {}

                // 打印表体单元格日志（宽识别，便于定位 tag 单元格）
                try {
                  const compName = (component && component.name) ? component.name : "";
                  const setName = (component && component.containingComponentSet && component.containingComponentSet.name) ? component.containingComponentSet.name : "";
                  const allLower = (compName + " " + setName).toLowerCase();
                  const flags = [];
                  if (allLower.includes("tag") || allLower.includes("标签") || allLower.includes("badge") || allLower.includes("chip") || allLower.includes("pill")) {
                    flags.push("maybeTag");
                  }
                  if (setName.toLowerCase().includes("table") && setName.toLowerCase().includes("cell")) {
                    flags.push("table-cell");
                  }
                  sendLog(`📦 表体单元格: 字段=${String(token || '').trim()} component=${compName} set=${setName} id=${inst.id} flags=${flags.join(',')}`);
          // 列出嵌套实例，辅助定位 wrapper
          const nestedInstances = inst.findAll(n => n.type === "INSTANCE");
          sendLog(`   ↳ 嵌套实例数量: ${nestedInstances.length}`);
          for (let k = 0; k < Math.min(3, nestedInstances.length); k++) {
            const ni = nestedInstances[k];
            const niMain = (ni.mainComponent && ni.mainComponent.name) ? ni.mainComponent.name : "";
            const niSet = (ni.mainComponent && ni.mainComponent.containingComponentSet && ni.mainComponent.containingComponentSet.name) ? ni.mainComponent.containingComponentSet.name : "";
            sendLog(`      • ${k+1}) name=${ni.name} main=${niMain} set=${niSet} id=${ni.id}`);
          }

          // 如果该字段为“状态/标签”规范，解析「」为类型并设置到嵌套的 tags-wrapper
          try {
            const statusList = parseStatusDisplayAndTypeList(token);
            if (Array.isArray(statusList) && statusList.length > 0) {
              const first = statusList[0];
              const typeVal = (first && first.type) ? first.type : "";
              const displayVal = (first && first.display) ? first.display : null;
              if (typeVal) {
                const wrappers = nestedInstances.filter(w => (
                  w.type === "INSTANCE" && (
                    String(w.name || "").toLowerCase().includes("tags-wrapper") ||
                    String(((w.mainComponent && w.mainComponent.name) || "")).toLowerCase().includes("tags-wrapper")
                  )
                ));
                if (wrappers.length > 0) {
                  sendLog(`🔎 插入式：找到 tags-wrapper 实例: count=${wrappers.length}`);
                  sendLog("🆕 插入式版本标记：insert-path-props-keys-v1");
                  wrappers.forEach(w => {
                    const wMainName = (w.mainComponent && w.mainComponent.name) ? w.mainComponent.name : "";
                    sendLog(`    wrapper: name=${w.name}, id=${w.id}, main(before)=${wMainName}`);
                    // 诊断：在读取属性前打印基本可用性
                    try {
                      const hasMain = !!w.mainComponent;
                      const hasProps = !!w.componentProperties;
                      const propsType = typeof w.componentProperties;
                      const varProps = (w.variantProperties && typeof w.variantProperties === 'object') ? Object.keys(w.variantProperties) : [];
                      sendLog(`    [diag] props-check-begin hasMain=${hasMain} hasProps=${hasProps} propsType=${propsType} variantPropsKeys=[${varProps.join(',')}]`);
                    } catch (e) {
                      sendLog(`    [diag] props-check-begin error=${e}`);
                    }
                    // 额外诊断：打印准备设置的值
                    try {
                      sendLog(`    [diag] will-set 类型: typeVal=${String(typeVal)} displayVal=${String(displayVal)}`);
                    } catch (_) {}
                    try { sendLog("    [diag] checkpoint: before props print"); } catch (_) {}
                    let variantKeys = [];
                    try {
                      const wPropKeys = (w.componentProperties && typeof w.componentProperties === 'object') ? Object.keys(w.componentProperties) : [];
                      sendLog(`    wrapper componentProperties keys: [${wPropKeys.join(',')}]`);
                      variantKeys = (w.variantProperties && typeof w.variantProperties === 'object') ? Object.keys(w.variantProperties) : [];
                      sendLog(`    wrapper variantProperties keys: [${variantKeys.join(',')}]`);
                      try { sendLog("    [diag] checkpoint: after variant keys"); } catch (_) {}
                      try { sendLog(`    wrapper variantProperties values: ${JSON.stringify(w.variantProperties || {})}`); } catch (_) {}
                    } catch (e) {
                      sendLog(`    [diag] props-print fallback error=${e}`);
                    }

                    // 枚举可用的变体值：遍历组件集的所有变体，收集每个键的所有可能值
                    let variantOptionsMap = {};
                    try {
                      const compSet = (w.mainComponent && w.mainComponent.containingComponentSet) ? w.mainComponent.containingComponentSet : null;
                      if (compSet && Array.isArray(compSet.children)) {
                        for (const child of compSet.children) {
                          try {
                            const vp = (child && child.type === "COMPONENT" && child.variantProperties) ? child.variantProperties : null;
                            if (vp && typeof vp === 'object') {
                              for (const key of Object.keys(vp)) {
                                if (!variantOptionsMap[key]) variantOptionsMap[key] = new Set();
                                variantOptionsMap[key].add(String(vp[key]));
                              }
                            }
                          } catch (_) {}
                        }
                      }
                    } catch (e) {
                      sendLog(`    [diag] collect-variant-options error=${e}`);
                    }
                    // 打印可用值
                    try {
                      const printable = Object.fromEntries(Object.entries(variantOptionsMap).map(([k,v]) => [k, Array.from(v)]));
                      sendLog(`    wrapper variant options: ${JSON.stringify(printable)}`);
                    } catch (_) {}
                    try { sendLog("    [diag] checkpoint: after variant options"); } catch (_) {}
                    // 识别是否为多状态规范（例如“有效/无效”等），用于阻止插入式统一设置
                    const isMultiStatusSpec = Array.isArray(statusList) && statusList.length > 1;

                    // 识别 wrapper 是否位于 /table-cell 下，避免插入式全局设置覆盖表体行级设置
                    let isUnderTableCell = false;
                    try {
                      let parentNode = w.parent;
                      while (parentNode) {
                        if (parentNode.type === "INSTANCE" && parentNode.mainComponent) {
                          const setName = (parentNode.mainComponent.containingComponentSet && parentNode.mainComponent.containingComponentSet.name) ? parentNode.mainComponent.containingComponentSet.name : "";
                          const compName = parentNode.mainComponent.name || "";
                          const lower = `${String(setName).toLowerCase()} ${String(compName).toLowerCase()}`;
                          if (lower.includes("/table-cell")) { isUnderTableCell = true; break; }
                        }
                        parentNode = parentNode.parent;
                      }
                      if (isUnderTableCell) {
                        sendLog("⚠️ 插入式：检测到 /table-cell 下的 wrapper，跳过全局变体映射以保留行级设置");
                      }
                    } catch (_) {}

                    // 简单同义/模糊匹配：将期望值映射到可用枚举值
                    function pickVariantValue(key, desired) {
                      if (!desired) return null;
                      const opts = variantOptionsMap[key] ? Array.from(variantOptionsMap[key]) : [];
                      if (opts.length === 0) return null;
                      const norm = String(desired).trim();
                      // 1) 完全匹配
                      const exact = opts.find(o => String(o).trim() === norm);
                      if (exact) return exact;
                      // 2) 包含匹配（中英文）
                      const byIncludes = opts.find(o => String(o).includes(norm) || norm.includes(String(o)));
                      if (byIncludes) return byIncludes;
                      // 3) 同义词映射
                      const synonyms = {
                        "有效": ["成功", "已启用", "启用", "默认"],
                        "无效": ["失败", "禁用", "关闭", "不可用"],
                        "绿色": ["成功", "绿", "Green"],
                        "灰色": ["灰", "禁用", "不可用", "Disabled", "Gray"],
                      };
                      const list = synonyms[norm] || [];
                      const syn = opts.find(o => list.some(s => String(o).includes(s) || String(o).trim() === s));
                      if (syn) return syn;
                      return null;
                    }

                    // 设置候选变体键：优先尝试“类型”，若 wrapper 存在其它变体键则一并尝试
                    let candidateProps = ["类型"]; 
                    try {
                      if (Array.isArray(variantKeys) && variantKeys.length > 0) {
                        for (const k of variantKeys) {
                          if (!candidateProps.includes(k)) candidateProps.push(k);
                        }
                      }
                    } catch (_) {}
                    sendLog(`    [diag] candidateProps=${JSON.stringify(candidateProps)}`);
                    let changed = false;
                    try { sendLog("    [diag] setting-loop begin"); } catch (_) {}
                    // 在母组件生成阶段允许 /table-cell 下的 wrapper 执行变体切换
                    const allowWrapperChangeInBodyMother = true;
                    try {
                      if (isUnderTableCell && !allowWrapperChangeInBodyMother) {
                        sendLog("⚠️ 插入式：检测到 /table-cell 下的 wrapper，跳过全局变体映射以保留行级设置");
                      } else {
                        for (let cp of candidateProps) {
                          try {
                          const beforeName = (w.mainComponent && w.mainComponent.name) ? w.mainComponent.name : "";
                          const beforeVal = (w.componentProperties && Object.prototype.hasOwnProperty.call(w.componentProperties, cp)) ? w.componentProperties[cp] : undefined;
                          // 先尝试可映射枚举（先 display，再 type）；再尝试原始值
                          const preferDisplay = pickVariantValue(cp, displayVal);
                          const initialType = (typeVal && String(typeVal).trim().length > 0)
                            ? typeVal
                            : (Array.isArray(statusList) && statusList.length > 0 ? statusList[0] : null);
                          const preferType = pickVariantValue(cp, initialType);
                          let desiredVal; let triedLabel = "mapped";
                          if (preferDisplay) { desiredVal = preferDisplay; } else if (preferType) { desiredVal = preferType; } else { desiredVal = typeVal || displayVal || beforeVal; triedLabel = "raw"; }
                          try { sendLog(`    [diag] mapping ${cp}: preferDisplay=${String(preferDisplay)} preferType=${String(preferType)} chosen=${String(desiredVal)} label=${triedLabel}`); } catch (_) {}

                          const isVariantKey = Array.isArray(variantKeys) && variantKeys.includes(cp);
                          if (isVariantKey) {
                            // 变体键：优先使用 swapComponent 进行切换
                            try { sendLog(`    [diag] ${cp} 是变体键，使用 swapComponent 切换`); } catch (_) {}
                            const compSet = (w.mainComponent && w.mainComponent.containingComponentSet) ? w.mainComponent.containingComponentSet : null;
                            if (compSet && desiredVal) {
                              let swapped = false;
                              for (const child of compSet.children) {
                                try {
                                  const vp = (child && child.type === "COMPONENT" && child.variantProperties) ? child.variantProperties : null;
                                  if (vp && vp[cp] && String(vp[cp]).trim() === String(desiredVal).trim()) {
                                    const beforeSwap = (w.mainComponent && w.mainComponent.name) ? w.mainComponent.name : "";
                                    w.swapComponent(child);
                                    const afterSwap = (w.mainComponent && w.mainComponent.name) ? w.mainComponent.name : "";
                                    if (afterSwap !== beforeSwap) {
                                      sendLog(`✅ 插入式：通过 swapComponent 切换 ${cp}=${String(desiredVal)} 成功（variant: ${afterSwap}）`);
                                      changed = true;
                                      swapped = true;
                                      break;
                                    }
                                  }
                                } catch (e) {
                                  sendLog(`⚠️ 插入式：swapComponent 尝试失败：${e}`);
                                }
                              }
                              if (!swapped) {
                                sendLog(`⚠️ 插入式：未找到匹配 ${cp}=${String(desiredVal)} 的变体组件进行切换`);
                              }
                            } else {
                              sendLog(`⚠️ 插入式：组件集不可用或目标值为空，无法切换 ${cp}`);
                            }
                            // 对变体键增加回退：尝试 setProperties 写入值
                            if (!changed && desiredVal) {
                              try {
                                let toSet = {}; toSet[cp] = desiredVal;
                                w.setProperties(toSet);
                                const afterName = (w.mainComponent && w.mainComponent.name) ? w.mainComponent.name : "";
                                const afterVal = (w.componentProperties && Object.prototype.hasOwnProperty.call(w.componentProperties, cp)) ? w.componentProperties[cp] : undefined;
                                if (String(afterVal).trim() === String(desiredVal).trim()) {
                                  sendLog(`✅ 插入式：回退 setProperties 成功：${cp}=${String(desiredVal)}（${triedLabel}）（variant: ${afterName}，value: ${String(afterVal)}）`);
                                  changed = true;
                                  break;
                                } else {
                                  sendLog(`⚠️ 插入式：回退 setProperties 未观察到变化：${cp}=${String(desiredVal)}（variant: ${afterName}，value: ${String(afterVal)}）`);
                                }
                              } catch (e) {
                                sendLog(`⚠️ 插入式：回退 setProperties 失败：${cp}=${String(desiredVal)} err=${e}`);
                              }
                            }
                          } else {
                            // 非变体键：尝试 setProperties
                            let toSet = {}; toSet[cp] = desiredVal;
                            w.setProperties(toSet);
                            const afterName = (w.mainComponent && w.mainComponent.name) ? w.mainComponent.name : "";
                            const afterVal = (w.componentProperties && Object.prototype.hasOwnProperty.call(w.componentProperties, cp)) ? w.componentProperties[cp] : undefined;
                            if (afterName !== beforeName || String(afterVal).trim() === String(desiredVal).trim()) {
                              sendLog(`✅ 插入式：已设置 tags-wrapper 属性：${cp}=${String(desiredVal)}（${triedLabel}）（variant: ${afterName}，value: ${String(afterVal)}）`);
                              changed = true;
                              break;
                            } else {
                              sendLog(`⚠️ 插入式：设置 ${cp} 未观察到变化（variant: ${afterName}，value: ${String(afterVal)}），已尝试 ${triedLabel} 值`);
                            }
                          }
                          } catch (err) {
                            sendLog(`⚠️ 插入式：设置 ${cp} 失败：${err}`);
                          }
                        }
                      }
                    } catch (loopErr) {
                      sendLog(`⚠️ 插入式：setting-loop 异常：${loopErr}`);
                    }
                    try { sendLog(`    [diag] setting-loop end changed=${changed}`); } catch (_) {}
                    // 插入式：根据显示文本更新 wrapper 内部的文本节点（仅第一个）
                    try {
                      if (!isUnderTableCell && !isMultiStatusSpec && displayVal) {
                        const textNodes = w.findAll(n => n.type === "TEXT");
                        if (textNodes && textNodes.length > 0) {
                          const t = textNodes[0];
                          const fn = t.fontName;
                          if (fn && fn !== figma.mixed) {
                            // 非异步上下文：使用 Promise 而非 await，避免语法错误
                            figma.loadFontAsync(fn)
                              .then(() => {
                                try {
                                  t.characters = String(displayVal);
                                  sendLog(`✅ 插入式：已更新 tags-wrapper 文本=${String(displayVal)}`);
                                } catch (err) {
                                  sendLog(`⚠️ 插入式：写入 wrapper 文本失败：${err}`);
                                }
                              })
                              .catch((e) => {
                                sendLog(`⚠️ 插入式：更新 tags-wrapper 文本失败：${e}`);
                              });
                          } else {
                            sendLog("⚠️ 插入式：wrapper 文本节点字体不可用或混合，跳过更新");
                          }
                        } else {
                          sendLog("⚠️ 插入式：未在 tags-wrapper 内找到文本节点，无法写入显示文本");
                        }
                      }
                    } catch (e) {
                      sendLog(`⚠️ 插入式：写入 wrapper 文本时异常：${e}`);
                    }

                    if (!isUnderTableCell && !isMultiStatusSpec && !changed) {
                      const innerInsts = w.findAll(n => n.type === "INSTANCE");
                      sendLog(`    尝试在 wrapper 子实例设置属性，数量=${innerInsts.length}`);
                      for (let ii = 0; ii < innerInsts.length; ii++) {
                        const child = innerInsts[ii];
                        const cPropKeys = (child.componentProperties && typeof child.componentProperties === 'object') ? Object.keys(child.componentProperties) : [];
                        sendLog(`      子实例#${ii+1}: name=${child.name}, main=${child.mainComponent ? child.mainComponent.name : ''}, keys=[${cPropKeys.join(',')}]`);
                        const childVariantKeys = (child.variantProperties && typeof child.variantProperties === 'object') ? Object.keys(child.variantProperties) : [];
                        sendLog(`      子实例 variantProperties keys: [${childVariantKeys.join(',')}]`);
                        try { sendLog(`      子实例 variantProperties values: ${JSON.stringify(child.variantProperties || {})}`); } catch (_) {}
                        // 优先使用 swapComponent 依据变体枚举切换到期望值；失败再回退 setProperties
                        const desiredVals = [];
                        if (typeVal) desiredVals.push(String(typeVal).trim());
                        if (displayVal && String(displayVal).trim() !== String(typeVal || '').trim()) desiredVals.push(String(displayVal).trim());
                        const compSet = (child.mainComponent && child.mainComponent.containingComponentSet) ? child.mainComponent.containingComponentSet : null;
                        let localChanged = false;
                        if (compSet && desiredVals.length > 0) {
                          for (const val of desiredVals) {
                            try {
                              for (const sub of compSet.children) {
                                const vp = (sub && sub.type === "COMPONENT" && sub.variantProperties) ? sub.variantProperties : null;
                                if (vp && vp["类型"] && String(vp["类型"]).trim() === val) {
                                  const beforeSwap = (child.mainComponent && child.mainComponent.name) ? child.mainComponent.name : "";
                                  child.swapComponent(sub);
                                  const afterSwap = (child.mainComponent && child.mainComponent.name) ? child.mainComponent.name : "";
                                  if (afterSwap !== beforeSwap) {
                                    sendLog(`✅ 插入式：子实例通过 swapComponent 切换 类型=${val} 成功（variant: ${afterSwap}）`);
                                    changed = true; localChanged = true; break;
                                  }
                                }
                              }
                              if (localChanged) break;
                            } catch (e) {
                              sendLog(`⚠️ 插入式：子实例 swapComponent 失败：${e}`);
                            }
                          }
                          if (!localChanged) {
                            sendLog(`⚠️ 插入式：子实例未找到匹配 类型=[${desiredVals.join(',')}] 的变体进行切换`);
                          }
                        }
                        if (!localChanged) {
                          for (let cp of ["类型"]) {
                            try {
                              const beforeName = (child.mainComponent && child.mainComponent.name) ? child.mainComponent.name : "";
                              const beforeVal = (child.componentProperties && Object.prototype.hasOwnProperty.call(child.componentProperties, cp)) ? child.componentProperties[cp] : undefined;
                              let toSet = {}; toSet[cp] = typeVal; child.setProperties(toSet);
                              const afterName = (child.mainComponent && child.mainComponent.name) ? child.mainComponent.name : "";
                              const afterVal = (child.componentProperties && Object.prototype.hasOwnProperty.call(child.componentProperties, cp)) ? child.componentProperties[cp] : undefined;
                              if (afterName !== beforeName || afterVal === typeVal) {
                                sendLog(`✅ 插入式：子实例设置成功：${cp}=${typeVal} （variant: ${afterName}，value: ${String(afterVal)}）`);
                                changed = true; localChanged = true; break;
                              } else if (displayVal) {
                                sendLog(`⚠️ 插入式：子实例尝试 ${cp}=${typeVal} 未变化，改试 display 值`);
                                const beforeName2 = (child.mainComponent && child.mainComponent.name) ? child.mainComponent.name : "";
                                const beforeVal2 = (child.componentProperties && Object.prototype.hasOwnProperty.call(child.componentProperties, cp)) ? child.componentProperties[cp] : undefined;
                                let toSet2 = {}; toSet2[cp] = displayVal; child.setProperties(toSet2);
                                const afterName2 = (child.mainComponent && child.mainComponent.name) ? child.mainComponent.name : "";
                                const afterVal2 = (child.componentProperties && Object.prototype.hasOwnProperty.call(child.componentProperties, cp)) ? child.componentProperties[cp] : undefined;
                                if (afterName2 !== beforeName2 || afterVal2 === displayVal) {
                                  sendLog(`✅ 插入式：子实例设置成功：${cp}=${displayVal} （variant: ${afterName2}，value: ${String(afterVal2)}）`);
                                  changed = true; localChanged = true; break;
                                } else {
                                  sendLog(`⚠️ 插入式：子实例尝试 ${cp}=${displayVal} 仍未变化`);
                                }
                              }
                            } catch (err) {
                              sendLog(`⚠️ 插入式：子实例设置 ${cp} 失败：${err}`);
                            }
                          }
                        }
                        if (changed) break;
                      }
                      if (!changed) {
                        // 回退：优先尝试在 cell 上通过 swapComponent 切换；失败再 setProperties
                        const cellPropKeys = (inst.componentProperties && typeof inst.componentProperties === 'object') ? Object.keys(inst.componentProperties) : [];
                        sendLog(`    回退到 cell：componentProperties keys=[${cellPropKeys.join(',')}]`);
                        const cellVariantKeys = (inst.variantProperties && typeof inst.variantProperties === 'object') ? Object.keys(inst.variantProperties) : [];
                        sendLog(`    cell variantProperties keys: [${cellVariantKeys.join(',')}]`);
                        try { sendLog(`    cell variantProperties values: ${JSON.stringify(inst.variantProperties || {})}`); } catch (_) {}
                        const desiredVals = [];
                        if (typeVal) desiredVals.push(String(typeVal).trim());
                        if (displayVal && String(displayVal).trim() !== String(typeVal || '').trim()) desiredVals.push(String(displayVal).trim());
                        const compSet2 = (inst.mainComponent && inst.mainComponent.containingComponentSet) ? inst.mainComponent.containingComponentSet : null;
                        let cellChanged = false;
                        if (compSet2 && desiredVals.length > 0) {
                          for (const val of desiredVals) {
                            try {
                              for (const sub of compSet2.children) {
                                const vp = (sub && sub.type === "COMPONENT" && sub.variantProperties) ? sub.variantProperties : null;
                                if (vp && vp["类型"] && String(vp["类型"]).trim() === val) {
                                  const beforeSwap = (inst.mainComponent && inst.mainComponent.name) ? inst.mainComponent.name : "";
                                  inst.swapComponent(sub);
                                  const afterSwap = (inst.mainComponent && inst.mainComponent.name) ? inst.mainComponent.name : "";
                                  if (afterSwap !== beforeSwap) {
                                    sendLog(`✅ 插入式：cell 通过 swapComponent 切换 类型=${val} 成功（variant: ${afterSwap}）`);
                                    changed = true; cellChanged = true; break;
                                  }
                                }
                              }
                              if (cellChanged) break;
                            } catch (e) {
                              sendLog(`⚠️ 插入式：cell swapComponent 失败：${e}`);
                            }
                          }
                          if (!cellChanged) {
                            sendLog(`⚠️ 插入式：cell 未找到匹配 类型=[${desiredVals.join(',')}] 的变体进行切换`);
                          }
                        }
                        if (!cellChanged) {
                          for (let cp of ["类型"]) {
                            try {
                              const beforeName = (inst.mainComponent && inst.mainComponent.name) ? inst.mainComponent.name : "";
                              const beforeVal = (inst.componentProperties && Object.prototype.hasOwnProperty.call(inst.componentProperties, cp)) ? inst.componentProperties[cp] : undefined;
                              let toSet = {}; toSet[cp] = typeVal; inst.setProperties(toSet);
                              const afterName = (inst.mainComponent && inst.mainComponent.name) ? inst.mainComponent.name : "";
                              const afterVal = (inst.componentProperties && Object.prototype.hasOwnProperty.call(inst.componentProperties, cp)) ? inst.componentProperties[cp] : undefined;
                              if (afterName !== beforeName || afterVal === typeVal) {
                                sendLog(`✅ 插入式：已在 cell 上设置属性：${cp}=${typeVal} （variant: ${afterName}，value: ${String(afterVal)}）`);
                                changed = true; cellChanged = true; break;
                              } else if (displayVal) {
                                sendLog(`⚠️ 插入式：cell 尝试 ${cp}=${typeVal} 未变化，改试 display 值`);
                                const beforeName2 = (inst.mainComponent && inst.mainComponent.name) ? inst.mainComponent.name : "";
                                const beforeVal2 = (inst.componentProperties && Object.prototype.hasOwnProperty.call(inst.componentProperties, cp)) ? inst.componentProperties[cp] : undefined;
                                let toSet2 = {}; toSet2[cp] = displayVal; inst.setProperties(toSet2);
                                const afterName2 = (inst.mainComponent && inst.mainComponent.name) ? inst.mainComponent.name : "";
                                const afterVal2 = (inst.componentProperties && Object.prototype.hasOwnProperty.call(inst.componentProperties, cp)) ? inst.componentProperties[cp] : undefined;
                                if (afterName2 !== beforeName2 || afterVal2 === displayVal) {
                                  sendLog(`✅ 插入式：已在 cell 上设置属性：${cp}=${displayVal} （variant: ${afterName2}，value: ${String(afterVal2)}）`);
                                  changed = true; cellChanged = true; break;
                                } else {
                                  sendLog(`⚠️ 插入式：cell 尝试 ${cp}=${displayVal} 仍未变化`);
                                }
                              }
                            } catch (err) {
                              sendLog(`⚠️ 插入式：在 cell 设置 ${cp} 失败：${err}`);
                            }
                          }
                          if (!cellChanged) {
                            sendLog(`⚠️ 插入式：未能设置属性，可能属性键不匹配或枚举值不存在：type=${typeVal}`);
                          }
                        }
                      }
                    }
                  });
                } else {
                  sendLog("⚠️ 插入式：未找到嵌套的 tags-wrapper 实例，无法设置类型");
                }
              }
            }
          } catch (_) {}
                } catch (_) {}
                
                // // 若该cell为 /table-cell 集合中的 tag 类型，查找并打印其内部的嵌套实例 tags-wrapper
                // try {
                //   const compNameLower = String(component.name || "").toLowerCase();
                //   const setNameLower = String(
                //     (component.containingComponentSet && component.containingComponentSet.name) || ""
                //   ).toLowerCase();
                //   const isTableCellSet = setNameLower.includes("/table-cell/tag");
                  
                //   if (isTableCellSet) {
                //     console.log(isTableCellSet);
                //     const wrappers = inst.findAll(n => (
                //       n.type === "INSTANCE" && (
                //         String(n.name || "").toLowerCase().includes("tags-wrapper") ||
                //         String((n.mainComponent && n.mainComponent.name) || "").toLowerCase().includes("tags-wrapper")
                //       )
                //     ));
                //     if (wrappers.length > 0) {
                //       sendLog(`🔎 tags-wrapper found under tag cell: count=${wrappers.length}`);
                //       wrappers.forEach((w, idx) => {
                //         sendLog(`tags-wrapper[${idx}]: name=${w.name}, id=${w.id}`);
                //       });
                //     } else {
                //       sendLog("⚠️ No tags-wrapper found under tag cell");
                //     }
                //   }
                // } catch (_) {}

                try {
                  inst.resize(160, inst.height);
                  // 记录最大高度
                  maxHeight = Math.max(maxHeight, inst.height);
                 
                  // 写入单元格文本（支持“操作”按顺序填充多个文本），并为“状态/标签”去掉「」部分
                  const textNodes = inst.findAll(n => n.type === "TEXT");
                  let texts = generateCellTexts(token, 0, (typeof selectedName !== 'undefined' ? selectedName : null));
                  const statusList0 = parseStatusDisplayAndTypeList(token);
                  if (statusList0 && statusList0.length > 0) {
                    const display0 = statusList0[0] ? statusList0[0].display : null;
                    if (display0) {
                      texts = [display0];
                    }
                  }
                  for (let idx = 0; idx < textNodes.length && idx < texts.length; idx++) {
                    const t = textNodes[idx];
                    const fn = t.fontName;
                    if (fn && fn !== figma.mixed) {
                      await figma.loadFontAsync(fn);
                      t.characters = texts[idx];
                    }
                  }
                } catch (e) {
                  sendLog(`❌ 处理表体组件项失败: ${e}`);
                }
              } catch (e) {
                sendLog(`❌ 导入表体组件项失败: ${e}`);
              }
        }
        
        // 设置容器的counterAxisAlignItems为MIN，子项通过 layoutAlign=STRETCH 适应行高
        bodyComponent.counterAxisAlignItems = "MIN";
        
        // 将所有表体实例高度设置为最大高度
        instances.forEach(inst => {
          try {
            inst.resize(160, maxHeight);
            // 同时保证填充容器设置生效
            try { inst.layoutAlign = 'STRETCH'; } catch (_) {}
          } catch (e) {
            sendLog(`❌ 调整表体实例高度失败: ${e}`);
          }
        });
        
        figma.currentPage.appendChild(bodyComponent);
        sendLog(`✅ 表体组件已生成`);
      } catch (e) {
        sendLog(`❌ 生成表体组件失败: ${e}`);
        figma.notify("生成表体组件失败");
      }
      
      // 3. 生成组合表格（使用普通框架而非组件，并且使用已生成的表头组件和表体组件的实例）
      const tableContainer = figma.createFrame();
      tableContainer.name = `表格_${rowCount}行`;
      tableContainer.layoutMode = "VERTICAL";
      tableContainer.primaryAxisSizingMode = "AUTO";
      tableContainer.counterAxisSizingMode = "AUTO";
      tableContainer.itemSpacing = 0;
      tableContainer.paddingLeft = 0;
      tableContainer.paddingRight = 0;
      tableContainer.paddingTop = 0;
      tableContainer.paddingBottom = 0;
      tableContainer.x = Math.round(center.x - 200);
      tableContainer.y = Math.round(center.y + 200);
      
      try {
        // 3.1 使用已生成的表头组件创建实例
        if (headerComponent) {
          const headerInstance = headerComponent.createInstance();
          headerInstance.name = "表头";
          tableContainer.appendChild(headerInstance);
          sendLog(`✅ 已使用表头组件创建表格表头实例`);
        }
        
        // 3.2 为每行创建表体组件的实例
        for (let rowIndex = 0; rowIndex < rowCount; rowIndex++) {
          if (bodyComponent) {
            const bodyInstance = bodyComponent.createInstance();
            bodyInstance.name = `表体行${rowIndex + 1}`;
            
            // 修改表体实例中的文本内容，为不同行填充对应字段的数据
            const children = bodyInstance.children || [];
            for (let i = 0; i < tokens.length && i < children.length; i++) {
              const cell = children[i];
              const compSel = selectComponentForToken(tokens[i]);
              const textNodes = cell.findAll(n => n.type === "TEXT");
              let texts = generateCellTexts(tokens[i], rowIndex, compSel.name || null);

              // 若是“状态/标签”列，按「」语法：显示文本为去掉「」内容，
              // 「」里的值作为嵌套 tags-wrapper 的“类型”变体目标值
              const statusList = parseStatusDisplayAndTypeList(tokens[i]);
              const hasStatusSpec = statusList.length > 0;
              let displayForRow = null;
              let typeForRow = null;
              if (hasStatusSpec) {
                const idxPick = statusList.length > 0 ? (rowIndex % statusList.length) : 0;
                displayForRow = statusList[idxPick] ? statusList[idxPick].display : null;
                typeForRow = statusList[idxPick] ? statusList[idxPick].type : null;
                // 映射回退：若未提供「」中的类型值，则根据显示文本关键字推断
                if ((!typeForRow || String(typeForRow).trim() === "") && displayForRow) {
                  const dl = String(displayForRow).toLowerCase();
                  if (dl.includes("有效")) typeForRow = "绿色";
                  else if (dl.includes("无效")) typeForRow = "灰色";
                }
              }
              if (displayForRow) {
                texts = [displayForRow];
              }
              for (let idx = 0; idx < textNodes.length && idx < texts.length; idx++) {
                const t = textNodes[idx];
                const fn = t.fontName;
                if (fn && fn !== figma.mixed) {
                  try {
                    await figma.loadFontAsync(fn);
                    t.characters = texts[idx];
                  } catch (e) {
                    sendLog(`❌ 更新表体文本失败: ${e}`);
                  }
                }
              }

              // 如果这是标签单元格（以是否存在 tags-wrapper 为准）且定义了类型值，则设置 tags-wrapper 的“类型”属性
              try {
                if (typeForRow) {
                  const mainComp = cell.mainComponent ? cell.mainComponent : null;
                  const compNameLower = String((mainComp && mainComp.name) || "").toLowerCase();
                  const setNameLower = String((mainComp && mainComp.containingComponentSet && mainComp.containingComponentSet.name) || "").toLowerCase();
                  const wrappers = cell.findAll(n => (
                    n.type === "INSTANCE" && (
                      String(n.name || "").toLowerCase().includes("tags-wrapper") ||
                      String(((n.mainComponent && n.mainComponent.name) || "")).toLowerCase().includes("tags-wrapper")
                    )
                  ));
                  if (wrappers.length > 0) {
                    // 识别为标签单元格：存在 tags-wrapper 即认为需要设置
                    if (wrappers.length > 0) {
                      sendLog(`🔎 找到 tags-wrapper 实例: count=${wrappers.length}`);
                      const cellMainName = (mainComp && mainComp.name) ? mainComp.name : "";
                      const cellSetName = (mainComp && mainComp.containingComponentSet && mainComp.containingComponentSet.name) ? mainComp.containingComponentSet.name : "";
                      sendLog(`    所在 cell: component=${cellMainName}, set=${cellSetName}`);
                    wrappers.forEach(w => {
                      const wMainName = (w.mainComponent && w.mainComponent.name) ? w.mainComponent.name : "";
                      sendLog(`    wrapper: name=${w.name}, id=${w.id}, main(before)=${wMainName}`);
                      // 不再依赖 componentPropertyDefinitions，避免在变体组件上抛错

                        // 依次尝试可能的变体属性名
                        const candidateProps = ["类型", "颜色", "状态", "风格", "样式"]; 
                        let changed = false;
                        
                        // 收集 wrapper 所在组件集的所有变体枚举值
                        let variantOptionsMap = {};
                        try {
                          const compSet = (w.mainComponent && w.mainComponent.containingComponentSet) ? w.mainComponent.containingComponentSet : null;
                          if (compSet && Array.isArray(compSet.children)) {
                            for (const child of compSet.children) {
                              try {
                                const vp = (child && child.type === "COMPONENT" && child.variantProperties) ? child.variantProperties : null;
                                if (vp && typeof vp === 'object') {
                                  for (const key of Object.keys(vp)) {
                                    if (!variantOptionsMap[key]) variantOptionsMap[key] = new Set();
                                    variantOptionsMap[key].add(String(vp[key]));
                                  }
                                }
                              } catch (_) {}
                            }
                          }
                        } catch (_) {}
                        
                        function pickVariantValue(key, desired) {
                          if (!desired) return null;
                          const opts = variantOptionsMap[key] ? Array.from(variantOptionsMap[key]) : [];
                          if (opts.length === 0) return null;
                          const norm = String(desired).trim();
                          const exact = opts.find(o => String(o).trim() === norm);
                          if (exact) return exact;
                          const byIncludes = opts.find(o => String(o).includes(norm) || norm.includes(String(o)));
                          if (byIncludes) return byIncludes;
                          const synonyms = {
                            "有效": ["成功", "已启用", "启用", "默认"],
                            "无效": ["失败", "禁用", "关闭", "不可用"],
                            "绿色": ["成功", "绿", "Green"],
                            "灰色": ["灰", "禁用", "不可用", "Disabled", "Gray"],
                          };
                          const list = synonyms[norm] || [];
                          const syn = opts.find(o => list.some(s => String(o).includes(s) || String(o).trim() === s));
                          if (syn) return syn;
                          return null;
                        }

                        // 尝试对候选键逐一进行变体切换（不依赖 defs）
                        for (let cp of candidateProps) {
                          try {
                            const beforeName = (w.mainComponent && w.mainComponent.name) ? w.mainComponent.name : "";
                            // 先尝试枚举映射（优先显示文本，再类型），否则用原始类型值
                            const preferDisplay = pickVariantValue(cp, displayForRow);
                            const preferType = pickVariantValue(cp, typeForRow);
                            let desiredVal = preferDisplay || preferType || typeForRow || displayForRow || null;
                            const compSet = (w.mainComponent && w.mainComponent.containingComponentSet) ? w.mainComponent.containingComponentSet : null;
                            let swapped = false;
                            if (compSet && desiredVal) {
                              for (const child of compSet.children) {
                                try {
                                  const vp = (child && child.type === "COMPONENT" && child.variantProperties) ? child.variantProperties : null;
                                  if (vp && vp[cp] && String(vp[cp]).trim() === String(desiredVal).trim()) {
                                    const beforeSwap = (w.mainComponent && w.mainComponent.name) ? w.mainComponent.name : "";
                                    w.swapComponent(child);
                                    const afterSwap = (w.mainComponent && w.mainComponent.name) ? w.mainComponent.name : "";
                                    if (afterSwap !== beforeSwap) {
                                      sendLog(`✅ 已通过 swapComponent 切换 ${cp}=${String(desiredVal)}（variant: ${afterSwap}）`);
                                      changed = true;
                                      swapped = true;
                                      break;
                                    }
                                  }
                                } catch (e) {
                                  sendLog(`⚠️ swapComponent 尝试失败：${e}`);
                                }
                              }
                            }
                            if (!swapped) {
                              // 兜底：尝试 setProperties（适用于属性型而非变体键的情况）
                              try {
                                const toSet = {}; toSet[cp] = desiredVal || typeForRow;
                                w.setProperties(toSet);
                                const afterName = (w.mainComponent && w.mainComponent.name) ? w.mainComponent.name : "";
                                if (afterName !== beforeName) {
                                  sendLog(`✅ 已设置 tags-wrapper 变体属性：${cp}=${desiredVal || typeForRow} （variant: ${afterName}）`);
                                  changed = true;
                                  break;
                                } else {
                                  sendLog(`⚠️ 尝试设置 ${cp}=${desiredVal || typeForRow} 但变体未变化，可能值不在枚举中`);
                                }
                              } catch (err) {
                                sendLog(`⚠️ 设置 ${cp} 失败：${err}`);
                              }
                            }
                          } catch (err) {
                            sendLog(`⚠️ 处理 ${cp} 时异常：${err}`);
                          }
                        }

                        // 同步更新 wrapper 内部文本为 displayForRow（去掉「」），仅更新第一个文本节点
                        try {
                          if (displayForRow) {
                            const wTextNodes = w.findAll(n => n.type === "TEXT");
                            if (wTextNodes && wTextNodes.length > 0) {
                              const t0 = wTextNodes[0];
                              const fn0 = t0.fontName;
                              if (fn0 && fn0 !== figma.mixed) {
                                figma.loadFontAsync(fn0)
                                  .then(() => {
                                    try {
                                      t0.characters = String(displayForRow);
                                      sendLog(`✅ 已更新 wrapper 文本=${String(displayForRow)}`);
                                    } catch (err) {
                                      sendLog(`⚠️ 写入 wrapper 文本失败：${err}`);
                                    }
                                  })
                                  .catch((e) => {
                                    sendLog(`⚠️ 加载 wrapper 字体失败：${e}`);
                                  });
                              } else {
                                sendLog("⚠️ wrapper 文本字体不可用或混合，跳过更新");
                              }
                            } else {
                              sendLog("⚠️ 未找到 wrapper 文本节点，无法写入显示文本");
                            }
                          }
                        } catch (e) {
                          sendLog(`⚠️ 更新 wrapper 文本异常：${e}`);
                        }

                        // 若 wrapper 未成功变化，尝试设置其子实例
                        if (!changed) {
                          const innerInsts = w.findAll(n => n.type === "INSTANCE");
                          sendLog(`    尝试在 wrapper 子实例设置属性，数量=${innerInsts.length}`);
                          for (let ii = 0; ii < innerInsts.length; ii++) {
                            const child = innerInsts[ii];
                            sendLog(`      子实例#${ii+1}: name=${child.name}, main=${child.mainComponent ? child.mainComponent.name : ''}`);
                            for (let cp of ["类型", "颜色", "状态", "风格", "样式"]) {
                              try {
                                const compSet = (child.mainComponent && child.mainComponent.containingComponentSet) ? child.mainComponent.containingComponentSet : null;
                                let desiredVal = pickVariantValue(cp, displayForRow) || pickVariantValue(cp, typeForRow) || typeForRow;
                                let swapped = false;
                                if (compSet && desiredVal) {
                                  for (const variantChild of compSet.children) {
                                    try {
                                      const vp = (variantChild && variantChild.type === "COMPONENT" && variantChild.variantProperties) ? variantChild.variantProperties : null;
                                      if (vp && vp[cp] && String(vp[cp]).trim() === String(desiredVal).trim()) {
                                        const beforeName = (child.mainComponent && child.mainComponent.name) ? child.mainComponent.name : "";
                                        child.swapComponent(variantChild);
                                        const afterName = (child.mainComponent && child.mainComponent.name) ? child.mainComponent.name : "";
                                        if (afterName !== beforeName) {
                                          sendLog(`✅ 子实例通过 swapComponent 设置成功：${cp}=${desiredVal} （variant: ${afterName}）`);
                                          changed = true;
                                          swapped = true;
                                          break;
                                        }
                                      }
                                    } catch (e) {
                                      sendLog(`⚠️ 子实例 swapComponent 尝试失败：${e}`);
                                    }
                                  }
                                }
                                if (!swapped) {
                                  try {
                                    const beforeName = (child.mainComponent && child.mainComponent.name) ? child.mainComponent.name : "";
                                    const toSet = {}; toSet[cp] = desiredVal;
                                    child.setProperties(toSet);
                                    const afterName = (child.mainComponent && child.mainComponent.name) ? child.mainComponent.name : "";
                                    if (afterName !== beforeName) {
                                      sendLog(`✅ 子实例设置成功：${cp}=${desiredVal} （variant: ${afterName}）`);
                                      changed = true;
                                      break;
                                    } else {
                                      sendLog(`⚠️ 子实例尝试 ${cp}=${desiredVal} 未变化`);
                                    }
                                  } catch (err2) {
                                    sendLog(`⚠️ 子实例 setProperties 失败：${err2}`);
                                  }
                                }
                              } catch (err) {
                                sendLog(`⚠️ 子实例设置 ${cp} 失败：${err}`);
                              }
                            }
                            if (changed) break;
                          }
                          if (!changed) {
                            sendLog("⚠️ 未能识别可设置的变体属性或值不匹配，未修改");
                          }
                        }
                      });
                    } else {
                      sendLog("⚠️ 未找到嵌套的 tags-wrapper 实例，无法设置类型");
                    }
                  }
                }
              } catch (e) {
                // 忽略局部设置失败以不中断整体流程
              }
            }
            
            tableContainer.appendChild(bodyInstance);
          }
        }
        
        sendLog(`✅ 已使用表头组件和表体组件创建组合表格`);
      } catch (e) {
        sendLog(`❌ 创建组合表格失败: ${e}`);
        figma.notify("创建组合表格失败");
      }
      
      figma.currentPage.appendChild(tableContainer);
      
      // 完成通知
      figma.notify(`已生成表头组件、表体组件和组合表格（${rowCount} 行）`);
    })();
    return;
  }
  
  // 在画布上插入表体：横向自动布局，默认每项宽度 160px
  if (msg.type === "insertBodyComponents" && Array.isArray(msg.tokens)) {
    (async () => {
      // 创建横向自动布局的容器作为本地组件
      const frame = figma.createFrame();
      frame.name = "表体";
      frame.layoutMode = "HORIZONTAL";
      frame.primaryAxisSizingMode = "AUTO";
      frame.counterAxisSizingMode = "AUTO";
      frame.itemSpacing = 0;
      frame.paddingLeft = 0;
      frame.paddingRight = 0;
      frame.paddingTop = 0;
      frame.paddingBottom = 0;

      // 放置位置：如果有表头位置记录，则放在表头下方20px处，否则放在视口中心
      const center = figma.viewport.center;
      frame.x = Math.round(center.x);
      
      if (lastHeaderY !== null && lastHeaderHeight !== null) {
        // 在表头下方20px处放置表体
        frame.y = Math.round(lastHeaderY + lastHeaderHeight + 20);
      } else {
        // 如果没有表头位置记录，则放在视口中心
        frame.y = Math.round(center.y);
      }
      
      figma.currentPage.appendChild(frame);

      // 存储所有实例，用于计算最大高度
      const instances = [];
      let maxHeight = 0;
      
      // 遍历每个字段
      for (let i = 0; i < msg.tokens.length; i++) {
        const token = msg.tokens[i];
        let componentKey = null;
        
        // 调整优先级：在列表视图下，优先使用用户选择的组件
        if (msg.isToggleViewOn && msg.selectedOptions && msg.selectedOptions[i]) {
          const selectedName = msg.selectedOptions[i];
          const selectedComponent = comps.find(comp => comp.name === selectedName);
          if (selectedComponent) {
            componentKey = selectedComponent.key;
          }
        }
        
        // 如果用户没有选择或选择无效，则使用自动选择逻辑
        if (!componentKey) {
          const auto = selectComponentForToken(token);
          if (auto && auto.key) {
            componentKey = auto.key;
          } else if (comps && comps.length > 0) {
            componentKey = comps[0].key;
          } else {
            sendLog(`⚠️ 没有可用的组件`);
            continue;
          }
        }

        // 如果找不到合适的组件，跳过此项
        if (!componentKey) {
          sendLog(`⚠️ 无法找到合适的组件，跳过字段: ${token}`);
          continue;
        }

        // 导入组件并创建实例
        try {
          const component = await figma.importComponentByKeyAsync(componentKey);
          const inst = component.createInstance();
          instances.push(inst);
          frame.appendChild(inst);
          // 让单元格在交叉轴（高度）填充容器
          try { inst.layoutAlign = 'STRETCH'; } catch (_) {}
          
          // 打印表体单元格日志（宽识别，便于定位 tag 单元格）
          try {
            const compName = (component && component.name) ? component.name : "";
            const setName = (component && component.containingComponentSet && component.containingComponentSet.name) ? component.containingComponentSet.name : "";
            const allLower = (compName + " " + setName).toLowerCase();
            const flags = [];
            if (allLower.includes("tag") || allLower.includes("标签") || allLower.includes("badge") || allLower.includes("chip") || allLower.includes("pill")) {
              flags.push("maybeTag");
            }
            if (setName.toLowerCase().includes("table") && setName.toLowerCase().includes("cell")) {
              flags.push("table-cell");
            }
            const mainName = (inst.mainComponent && inst.mainComponent.name) ? inst.mainComponent.name : "";
            const parentName = (inst.parent && inst.parent.name) ? inst.parent.name : "";
            sendLog(`📦 表体单元格: 字段=${String(token || '').trim()} component=${compName} set=${setName} id=${inst.id} flags=${flags.join(',')}`);
            sendLog(`    mainComponent=${mainName}, parent=${parentName}, size=${Math.round(inst.width)}x${Math.round(inst.height)}`);
            // 列出嵌套实例，辅助定位 wrapper
            const nestedInstances = inst.findAll(n => n.type === "INSTANCE");
            sendLog(`   ↳ 嵌套实例数量: ${nestedInstances.length}`);
            for (let k = 0; k < Math.min(3, nestedInstances.length); k++) {
              const ni = nestedInstances[k];
              const niMain = (ni.mainComponent && ni.mainComponent.name) ? ni.mainComponent.name : "";
              const niSet = (ni.mainComponent && ni.mainComponent.containingComponentSet && ni.mainComponent.containingComponentSet.name) ? ni.mainComponent.containingComponentSet.name : "";
              sendLog(`      • ${k+1}) name=${ni.name} main=${niMain} set=${niSet} id=${ni.id}`);
            }
          } catch (_) {}

          // 固定宽度 160px，记录原始高度
          try {
            inst.resize(160, inst.height);
            maxHeight = Math.max(maxHeight, inst.height);
          } catch (_) {}

          // 尝试写入文本（这里应该接入AI生成与字段名称相关的数据，暂时使用模拟数据）
          try {
            const textNodes = inst.findAll(n => n.type === "TEXT");
            for (const t of textNodes) {
              const fn = t.fontName;
              if (fn && fn !== figma.mixed) {
                await figma.loadFontAsync(fn);
                // 插入表体时，根据字段规范生成文本（首个值或固定内容），
                // 若为“状态/标签”规范则优先使用去掉「」的显示文本
                let textContent = generateCellText(token, 0, null);
                const statusList = parseStatusDisplayAndTypeList(token);
                if (Array.isArray(statusList) && statusList.length > 0 && statusList[0] && statusList[0].display) {
                  textContent = statusList[0].display;
                }
                t.characters = textContent;
                break; // 仅写入第一个文本节点
              }
            }
          } catch (e) {
            // 字体加载或覆盖失败则忽略
            sendLog(`❌ 写入文本失败: ${e}`);
          }
        } catch (e) {
        sendLog(`❌ 导入组件失败: ${e}`);
      }
    }
    
    // 设置容器的counterAxisAlignItems为MIN，子项通过 layoutAlign=STRETCH 适应行高
    frame.counterAxisAlignItems = "MIN";
        
    // 将所有实例高度设置为最大高度
    instances.forEach(inst => {
      try {
        inst.resize(160, maxHeight);
        // 同时保证填充容器设置生效
        try { inst.layoutAlign = 'STRETCH'; } catch (_) {}
      } catch (_) {}
    });

      figma.notify("已插入表体（" + msg.tokens.length + " 项）");
    })();
    return;
  }
};

// 解析字段文本规范：支持“:”或“：”后的值范围，以及【】/[]固定内容
function parseFieldSpec(fieldRaw) {
  const raw = String(fieldRaw || "").trim();
  const result = { label: raw, values: [], fixedValues: [] };

  // 拆分“标签：值1、值2 …”结构（兼容半角与全角冒号）
  const colonMatch = raw.split(/[:：]/);
  if (colonMatch.length >= 2) {
    result.label = colonMatch[0].trim();
    const tail = colonMatch.slice(1).join(":").trim();
    // 提取固定内容【】或[]
    const fixed = [];
    const bracketRegex = /(【([^】]+)】)|(\[([^\]]+)\])/g;
    let m;
    while ((m = bracketRegex.exec(tail)) !== null) {
      const val = (m[2] || m[4] || "").trim();
      if (val) fixed.push(val);
    }
    if (fixed.length > 0) {
      result.fixedValues = fixed;
    }
    // 若未出现固定内容，则尝试按常见分隔符拆分值范围（去掉中英文逗号）
    if (result.fixedValues.length === 0) {
      const list = tail.split(/[、;；\|\n]+/).map(s => s.trim()).filter(Boolean);
      result.values = list;
    }
  } else {
    // 兼容“标签(值1、值2 …)”结构：括号内视为值范围或固定内容
    const paren = raw.match(/^\s*(.*?)\s*\((.*)\)\s*$/);
    if (paren) {
      result.label = (paren[1] || "").trim();
      const tail = (paren[2] || "").trim();
      const fixed = [];
      const bracketRegex = /(【([^】]+)】)|(\[([^\]]+)\])/g;
      let m;
      while ((m = bracketRegex.exec(tail)) !== null) {
        const val = (m[2] || m[4] || "").trim();
        if (val) fixed.push(val);
      }
      if (fixed.length > 0) {
        result.fixedValues = fixed;
      }
      if (result.fixedValues.length === 0) {
        const list = tail.split(/[、;；\|\n]+/).map(s => s.trim()).filter(Boolean);
        result.values = list;
      }
    }
  }
  return result;
}

// 根据字段自动选择最合适的组件（用于非列表视图）
function selectComponentForToken(token) {
  const spec = parseFieldSpec(token);
  const label = (spec.label || "").toLowerCase();
  const bracketCount = Array.isArray(spec.fixedValues) ? spec.fixedValues.length : 0;
  // 1) 针对“操作”：使用集合为 action 的变体，按数量匹配
  if (label.includes("操作") || label.includes("action")) {
    const variants = compsBySetName && compsBySetName["action"] ? compsBySetName["action"] : [];
    if (bracketCount > 0) {
      const exact = variants.find(v => /数量\s*=\s*\d+/.test(v.name) && Number((v.name.match(/数量\s*=\s*(\d+)/)||[])[1]) === bracketCount);
      if (exact) return { key: exact.key, name: exact.name };
      if (bracketCount > 3) {
        const plus = variants.find(v => /数量\s*=\s*3\+/.test(v.name));
        if (plus) return { key: plus.key, name: plus.name };
      }
    }
    // 无数量或未匹配时，选择该集合下的第一个变体
    if (variants.length > 0) return { key: variants[0].key, name: variants[0].name };
    // 兜底：从全局查找名字包含 action 的项
    const actionAny = comps.find(c => c.name.toLowerCase() === "action" || c.name.toLowerCase().includes("action"));
    if (actionAny) return { key: actionAny.key, name: actionAny.name };
  }
  // 2) 关键字规则：状态/标签
  if (label.includes("状态") || label.includes("标签")) {
    const tag = comps.find(c => c.name.toLowerCase() === "tag" || c.name.toLowerCase().includes("tag"));
    if (tag) return { key: tag.key, name: tag.name };
  
  }

  // 3) 数量规则（非操作场景）：跨集合查找匹配“数量=n/3+”变体
  if (bracketCount > 0) {
    const allVariants = Object.values(compsBySetName || {}).flat();
    const exact = allVariants.find(v => /数量\s*=\s*\d+/.test(v.name) && Number((v.name.match(/数量\s*=\s*(\d+)/)||[])[1]) === bracketCount);
    if (exact) return { key: exact.key, name: exact.name };
    if (bracketCount > 3) {
      const plus = allVariants.find(v => /数量\s*=\s*3\+/.test(v.name));
      if (plus) return { key: plus.key, name: plus.name };
    }
  }
  // 4) 文本组件或第一个（优先严格匹配 "text"）
  let textComp = comps.find(c => c.name.toLowerCase() === "text");
  if (!textComp) {
    textComp = comps.find(c => c.name.toLowerCase().includes("text"));
  }
  if (textComp) return { key: textComp.key, name: textComp.name };
  if (comps && comps.length > 0) return { key: comps[0].key, name: comps[0].name };
  return { key: null, name: null };
}

// 从组件名称中解析“数量=n”或“数量=3+”
function parseComponentCount(componentName) {
  if (!componentName) return null;
  const m = String(componentName).match(/数量\s*=\s*(\d+\+?|\d+)/);
  if (!m) return null;
  const token = m[1];
  if (token.endsWith("+")) {
    const base = parseInt(token.slice(0, -1), 10);
    return { type: "min", value: isNaN(base) ? null : base };
  }
  const n = parseInt(token, 10);
  return { type: "exact", value: isNaN(n) ? null : n };
}

// 解析“状态”字段的每一项，抽取显示文本与「类型」变体值
// 例如："状态：有效「绿色」、无效「灰色" -> [{ display: "有效", type: "绿色" }, { display: "无效", type: "灰色" }]
function parseStatusDisplayAndTypeList(fieldRaw) {
  const raw = String(fieldRaw || "").trim();
  const parts = raw.split(/[:：]/);
  if (parts.length < 2) return [];
  const label = parts[0].trim();
  const tail = parts.slice(1).join(":").trim();
  const labelLower = label.toLowerCase();
  if (!(labelLower.includes("状态") || labelLower.includes("标签"))) return [];
  // 按常见分隔符拆分每一项
  const items = tail.split(/[、;；\|\n]+/).map(s => s.trim()).filter(Boolean);
  return items.map(item => {
    const typeMatch = item.match(/「([^」]*)」/); // 抽取「」中的值
    const typeVal = typeMatch ? String(typeMatch[1] || "").trim() : "";
    const displayText = String(item).replace(/「[^」]*」/g, "").trim(); // 去掉「」
    return { display: displayText, type: typeVal };
  });
}

// 根据字段规范与组件命名生成单元格文本
function generateCellText(fieldRaw, rowIndex, componentName) {
  const spec = parseFieldSpec(fieldRaw);
  const countRule = parseComponentCount(componentName);

  // 优先处理固定内容【】或[]：直接写入固定内容的组合，不再额外填充数据
  if (spec.fixedValues && spec.fixedValues.length > 0) {
    const fixedCount = spec.fixedValues.length;
    // 与组件“数量=n”规则匹配：不强制，但做一致性判断及提示
    if (countRule && countRule.value != null) {
      if (countRule.type === "exact" && countRule.value !== fixedCount) {
        sendLog(`⚠️ 组件数量规则(${countRule.value})与固定内容数量(${fixedCount})不一致: ${componentName || "(未知组件)"}`);
      } else if (countRule.type === "min" && fixedCount < countRule.value) {
        sendLog(`⚠️ 固定内容数量(${fixedCount})小于组件最小数量要求(${countRule.value}+): ${componentName || "(未知组件)"}`);
      }
    }
    // 写入固定内容，以顿号连接
    return spec.fixedValues.join("、");
  }

  // 若存在值范围（无固定内容），则随机取值以生成组合表格
  if (spec.values && spec.values.length > 0) {
    const idx = Math.floor(Math.random() * spec.values.length);
    return spec.values[idx];
  }

  // 无特殊规则时，回退到简单的模拟数据逻辑
  const fieldNameLower = (spec.label || "").toLowerCase();
  if (fieldNameLower.includes("名称") || fieldNameLower.includes("姓名")) {
    return "示例名称";
  } else if (fieldNameLower.includes("id") || fieldNameLower.includes("编号")) {
    return "ID-" + Math.floor(Math.random() * 10000).toString().padStart(4, '0');
  } else if (fieldNameLower.includes("状态")) {
    return "已完成";
  } else if (fieldNameLower.includes("日期")) {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  } else if (fieldNameLower.includes("时间")) {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  } else if (fieldNameLower.includes("金额") || fieldNameLower.includes("价格")) {
    return "¥" + (Math.random() * 1000).toFixed(2);
  } else if (fieldNameLower.includes("百分比") || fieldNameLower.includes("%")) {
    return (Math.random() * 100).toFixed(1) + "%";
  } else if (fieldNameLower.includes("描述") || fieldNameLower.includes("说明")) {
    return "这是一条描述信息。";
  } else {
    return "示例数据";
  }
}

// 为某组件生成一个或多个文本，支持“操作：[编辑][删除]”按顺序填充多个文本节点
function generateCellTexts(fieldRaw, rowIndex, componentName) {
  const spec = parseFieldSpec(fieldRaw);
  const labelLower = (spec.label || "").toLowerCase();

  // 若是“操作”且存在固定内容，按顺序返回每一项
  if ((labelLower.includes("操作") || labelLower.includes("action")) && spec.fixedValues && spec.fixedValues.length > 0) {
    return spec.fixedValues.slice();
  }
  // 其它情况复用单文本逻辑
  return [generateCellText(fieldRaw, rowIndex, componentName)];
}

// 根据字段名称生成模拟数据（实际应用中应该接入AI）
function generateMockDataForField(fieldName) {
  const fieldNameLower = fieldName.toLowerCase();
  
  // 模拟AI数据生成逻辑
  if (fieldNameLower.includes("名称") || fieldNameLower.includes("姓名")) {
    return "示例名称";
  } else if (fieldNameLower.includes("ID") || fieldNameLower.includes("编号")) {
    return "ID-" + Math.floor(Math.random() * 10000).toString().padStart(4, '0');
  } else if (fieldNameLower.includes("状态")) {
    return "已完成";
  } else if (fieldNameLower.includes("日期")) {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  } else if (fieldNameLower.includes("时间")) {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  } else if (fieldNameLower.includes("金额") || fieldNameLower.includes("价格")) {
    return "¥" + (Math.random() * 1000).toFixed(2);
  } else if (fieldNameLower.includes("百分比") || fieldNameLower.includes("%")) {
    return (Math.random() * 100).toFixed(1) + "%";
  } else if (fieldNameLower.includes("描述") || fieldNameLower.includes("说明")) {
    return "这是一条描述信息。";
  } else {
    // 默认数据
    return "示例数据";
  }
}
}
