// ============================================================
// 印前检查宿主脚本
// 运行于 Illustrator ExtendScript 环境,由 CEP 面板调用
// 入口函数: runPreflight()  返回 JSON 字符串
// ------------------------------------------------------------
// v3.7: 扫描核心重构为"图层→组→对象"一次树遍历(见 runPreflight 内注释):
//       隐藏图层/隐藏组的整棵子树直接跳过,可见性沿树向下传递,
//       不再逐对象沿 parent 链向上爬,每类对象独立扫描配额。
// v3.6: ① 油墨不再对复合路径组件重复统计 ② 矢量链接跳过分辨率检查
//       ③ 隐藏统计每类独立配额
// v3.5: ① 系统字体表缓存到全局 ② 移除文档出血解析死代码
//       ③ 文本框纳入出血测量 ④ 无位图时跳过 XMP 解析
//       ⑤ 出血测量 bounds 先行
// v5.9: 删除 runPreflight 内未使用的文档级 placedItems 变量(死代码)
// v5.10: 新增缺失字体诊断量(res.fontDiag)——系统字体表条目数/可用标志、
//        文档字体(doc.textFonts)判缺数、文本框口径判缺数、混合字体帧数,
//        用于真机定位"该报缺失却不报"的原因;不影响任何判定结果。
// v5.11: 诊断追加文档级文本框口径(doc.textFrames 全集,含隐藏/锁定,前 300 帧)——
//        与树遍历名单对比,判断缺失字体是否藏在树遍历扫不到的地方(符号内/插件外壳)。
// v5.12: 字体表条目同步记录 family/style,诊断下发"命中明细"——文档里出现的
//        每个字体名及其表内 family/style。用于甄别"缺失字体占位条目":
//        AI 会把文档引用的缺失字体也放进 app.textFonts(仅名字可用,family/style
//        常为空),导致 v5.8 起表跟随刷新后缺失字体被误判为"已安装"。
// v5.13 修复: 缺失字体被占位条目"洗白"——真机确认 zihunxinyanghei 以占位条目
//        (family=名字,无 style)存在于 app.textFonts,v5.8 起表跟随刷新后不再报。
//        现在建表时给占位条目打 ph 标记(无 style 且 family 为空/等于名字),
//        缺失判定改为"不在表里或仅为占位条目都算缺失";真激活字体(有
//        family/style)不受影响,v5.8 的"激活后不再误报"行为保持。
// v5.14: 前端修复——字体卡徽标"未转曲 N 个"与"缺字体 N"由三目二选一改为
//        并列双徽标(转曲状态主徽标 + 缺失字体副徽标),jsx 仅构建号跟随。
// v5.15 新增: ① 极小字号检测——字号 < 6pt(≈2.12mm)的文字印刷易糊/断笔,
//        树遍历文本框分支顺带读 size,样本记文字内容+字号,并入字体卡底部;
//        ② 缺失链接检测——链接图源文件 file.exists === false 时计入缺失,
//        清单条目带 missing 标记,并入图片嵌入卡。
// v5.16 精简: v5.10~v5.12 的诊断量(res.fontDiag/文档级扫描/命中明细/前端
//        诊断行)随根因确诊整体移除;占位条目过滤与极小字号徽标保留。
// v5.17: 前端精简——缺失字体括号说明与"检测方式"灰字、极小字号小标题与
//        建议灰字按用户要求移除,jsx 仅构建号跟随。
// v5.19 精简: ① 隐藏图层名单封顶 10→6 ② 分辨率样本封顶 15→8(前端字体名单
//        15→8 同步);③ 前端链接图清单两行并一行(路径移到悬停)。
// v5.21 新增: 隐藏文字统计——doc.textFrames 全集(含隐藏,封顶 500 帧)逐帧用
//        pfBlockInfo 判可见性,隐藏帧单独计数(hiddenText),字体名并入涉及
//        字体与缺失检测;可见文字口径不变。
// v6.8: 极小字号分两级——<6pt 计 1 处(黄色提示),其中 <5pt 再计 badCount
//        (红色提示)。badCount 嵌套在 count 之内;样本仍只按 <6pt 收,不重复列。
// v8.3 新增: 叠印(Overprint)检查 —— 卡6 加"叠印"分块(计数标红) + 右上角红徽标"有叠印"。
//        ① 图形(PathItem/CompoundPathItem): 读 pageItem 级 fillOverprint / strokeOverprint;
//        ② 文字(TextFrame): **真机实测(AI 28.0.0) pageItem 级这两个属性"不存在"**
//           ⇒ 只能读字符级 textRange.characterAttributes.overprintFill / overprintStroke;
//        ③ 每一次读取都包 try/catch,读不到/抛异常一律当 false —— 绝不抛、绝不误报;
//        ④ 分块排在"色版1~4%"之后、"描边<0.1mm"之前,与卡片新名
//           `油墨 · 叠印 · 描边粗细` 同序;叠印数**不并入主徽标计数**,只走 extraChip。
// ============================================================

// ExtendScript 无原生 JSON,且读取未声明的 JSON 标识符会直接报错,
// 因此使用独立命名的序列化函数,彻底绕开 JSON 标识符
function pfStringify(value) {
  function esc(s) {
    return String(s)
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\r/g, "\\r")
      .replace(/\n/g, "\\n")
      .replace(/\t/g, "\\t")
      // v8.6: 兜底转义其余 C0 控制字符(0x00~0x1F, 含 \b \f \v)。
      //   只转 \r\n\t 是不够的 —— 文本框 contents 里若混入 \u0008 之类控制字符,
      //   产出的 JSON 就是非法的,前端 JSON.parse 失败 ⇒ parseResult 返回 null
      //   ⇒ 整轮结果作废, 面板只报"脚本执行失败"。放在最后(前三条已把它们转成可见形式)。
      //   ⚠ 必须补足 4 位十六进制: 0x10~0x1F 直接拼 "\u000"+h 会得到 5 位(f), 仍非法。
      .replace(/[\u0000-\u001f]/g, function (c) {
        return "\\u" + ("0000" + c.charCodeAt(0).toString(16)).slice(-4);
      });
  }
  function ser(v) {
    if (v === null || v === undefined) return "null";
    var t = typeof v;
    if (t === "number") {
      // NaN / Infinity 不是合法 JSON,转成 null 防止前端解析失败
      if (isNaN(v) || !isFinite(v)) return "null";
      return String(v);
    }
    if (t === "boolean") return String(v);
    if (t === "string") return '"' + esc(v) + '"';
    if (v instanceof Array) {
      var a = [];
      for (var i = 0; i < v.length; i++) a.push(ser(v[i]));
      return "[" + a.join(",") + "]";
    }
    var parts = [];
    for (var k in v) {
      // v8.6: 跳过内部去重键 _k(仅 jsx 侧"同值合并"用, 前端从不读它)。
      //   只跳这一个具名键 —— 别写成 k.charAt(0)==="_", n 是前端在用的计数字段。
      if (k === "_k") continue;
      if (v.hasOwnProperty(k)) parts.push('"' + esc(k) + '":' + ser(v[k]));
    }
    return "{" + parts.join(",") + "}";
  }
  return ser(value);
}

// JSX 构建号: 随每次改动递增,并随每个返回值下发。
// 前端据此判断 ExtendScript 引擎里加载的是否为当前版本:
// 版本一致 → 跳过 $.evalFile 直接调用函数(省掉每次重载 28KB 脚本);
// 不一致/不存在 → 强制重载一次。这样开发期改完 JSX 无需重启 AI。
// v7.2: 仅随版本号递增(本版为面板文案一致化,检测逻辑与返回结构零改动)。
// v8.14: PF_BUILD 随修复递增(hover 色块坐标顺序修正,见 pfHoverMark)。
// v8.15: 卡④新增非本机图稿(NonNativeItem)检测,见 pfNonNativeOf。
// v8.16: 卡④新增「一键栅格化非本机图稿」,见 pfRasterizeNonNative。
// v8.17: 诊断日志(pfNNDiag)+执行反馈修复,见 pfRasterizeNonNative。
// v8.18: 修复真机 Invalid enumeration value —— 枚举属性防御式赋值+降级。
// v8.19: 毫秒级分段计时(排查栅格化耗时)+前端处理中提示常驻。
// v8.20: 取消自动检查(前端移除打开面板自动跑/焦点切换重扫);JSX 逻辑未改,仅同步版本号。
// v8.21: 卡⑤分辨率两张清单全量列出(低 300 / 高 610 不再截前 5,遍历后统一排序)。
// v8.22: 前端新增「悬停色块」开关(关闭即不发 pfHoverMark);JSX 逻辑未改,仅同步版本号。
// v8.23: 前端卡⑤清单折叠 + 往返耗时诊断;JSX 逻辑未改,仅同步版本号。
// v8.24: 准备阶段细分打点(fonts / clearHover / setupRest) + %TEMP%/pf_run_diag.txt 落盘。
// v8.25: 修复准备阶段 34s 瓶颈 —— 色块对象缓存 O(1) 清理,去掉 pageItems 全量遍历与无谓 redraw。
var PF_BUILD = "8.37";

var PT2MM = 0.3527777778;     // 1 pt = 0.3528 mm
var MAX_SCAN = 3000;          // 每类对象最多扫描数量(防大卡死)
var BLEED_MIN_MM = 3;         // 实际出血不足此值(mm)时提示露白风险
var TINY_PT = 6;              // v5.15: 字号低于此值(pt)判为极小字号(印刷易糊,黄色)
var TINY_BAD_PT = 5;          // v6.8: 字号低于此值(pt)判为极小字号·重度(红色)
var THIN_STROKE_MM = 0.1;     // v6.1: 描边宽 <0.1mm 判为过细(印刷易断线/丢失)
var LIGHT_CH = 5;             // v6.1: CMYK 某分量 0<值<5 判为色值极浅(色版不稳定)
var SAMPLE_CAP = 5;           // v7.8: 油墨类采样条数上限(**按不同值计**,同值只占 1 条并累加 n)

function pfRound(v) { return Math.round(v * 10) / 10; }

// ---- 计算四色油墨总量 C+M+Y+K; 返回 {total, type, desc} ----
//     total<0 表示非 CMYK 类(无法按四色相加判断)
function pfInkSum(c) {
  if (!c) return null;
  var tn = "";
  try { tn = c.typename; } catch (e) { return null; }

  if (tn === "CMYKColor") {
    var cy = Math.round(c.cyan), mg = Math.round(c.magenta),
        yl = Math.round(c.yellow), bk = Math.round(c.black);
    // v8.0: 分档用**原值**求和 —— 逐分量取整再相加会在 220/300 阈值附近偏 ±2(最多四个 0.5),
    //       把临界对象分错级(如 219.6+0.0+0.0+0.0 取整成 220 被误判"偏重")。
    //       desc 仍用取整后的分量(显示口径不变),前端显示 "= 总量" 时再统一四舍五入。
    var total = c.cyan + c.magenta + c.yellow + c.black;
    return { total: total, type: "cmyk", desc: "C" + cy + " M" + mg + " Y" + yl + " K" + bk };
  }
  if (tn === "GrayColor") {
    var g = Math.round(c.gray);
    return { total: c.gray, type: "cmyk", desc: "K" + g };   // v8.0: 同上,用原值分档
  }
  if (tn === "RGBColor") {
    var r = Math.round(c.red), gg = Math.round(c.green), b = Math.round(c.blue);
    return { total: -1, type: "rgb", desc: "RGB(" + r + "," + gg + "," + b + ")" };
  }
  if (tn === "SpotColor") {
    var sn = "";
    try { sn = c.spot.name; } catch (e2) {}
    return { total: -1, type: "spot", desc: "专色 " + sn };
  }
  // GradientColor / PatternColor / NoColor 等不判断
  return null;
}

// v8.5: 一次读齐 CMYK 四分量,同时产出"油墨总量"与"极浅通道"判定。
//   旧实现里 pfInkSum 与 pfLightChannel 各自回读四分量(共 8 次跨桥) ⇒ 合并为 4 次。
//   非 CMYK(Gray/RGB/专色/其他)原样交给 pfInkSum,light 恒为 null(与旧口径一致)。
//   返回 { total, type, desc, light }; light = 极浅说明串(str) 或 null。
//   ⚠ 读分量可能抛异常(混合色),由调用方 try/catch 兜住 —— 与 pfInkSum 行为一致。
function pfInkLightBoth(c) {
  if (!c) return null;
  var tn = "";
  try { tn = c.typename; } catch (e) { return null; }
  if (tn !== "CMYKColor") return pfInkSum(c);
  var vc = c.cyan, vm = c.magenta, vy = c.yellow, vk = c.black;   // 各读 1 次
  var cy = Math.round(vc), mg = Math.round(vm), yl = Math.round(vy), bk = Math.round(vk);
  var desc = "C" + cy + " M" + mg + " Y" + yl + " K" + bk;
  // v6.1 口径: 四舍五入后 0<值<5 视为极浅(恰为 0 不算); Gray 不判
  var light = ((cy > 0 && cy < LIGHT_CH) || (mg > 0 && mg < LIGHT_CH) ||
               (yl > 0 && yl < LIGHT_CH) || (bk > 0 && bk < LIGHT_CH)) ? desc : null;
  return { total: vc + vm + vy + vk, type: "cmyk", desc: desc, light: light };  // v8.0: 分档用原值
}

function pfSnippet(tf) {
  try {
    var s = tf.contents;
    s = s.replace(/[\r\n\t]+/g, " ");
    if (s.length > 12) s = s.substring(0, 12) + "...";
    return '"' + s + '"';
  } catch (e) { return "(文本)"; }
}

// v6.2: 取对象名(带引号),无 name 返回 "" —— 样本改结构化后由前端拼装展示
function pfObjName(it) {
  try { if (it.name && it.name !== "") return '"' + it.name + '"'; } catch (e) {}
  return "";
}

// v8.5: 原 pfLightChannel(单独跑一遍极浅判定)已并入上面的 pfInkLightBoth,
//   所有调用点统一改为"一次读出 ink+light",不再回读四分量。

// v8.3: 叠印读取——一律包 try/catch,读不到属性 / 属性不存在 / 抛异常 全部当 false。
//   不写成 obj[prop] 泛读是因为 Adobe 宿主对象对中括号取值偶有怪癖,显式写更稳。
//   图形侧(pageItem 级)与文字侧(字符级)各两个,共四个。
function pfOvpFill(obj) {
  try { return (obj.fillOverprint === true); } catch (e) { return false; }
}
function pfOvpStroke(obj) {
  try { return (obj.strokeOverprint === true); } catch (e) { return false; }
}
function pfCharOvpFill(ca) {
  try { return (ca.overprintFill === true); } catch (e) { return false; }
}
function pfCharOvpStroke(ca) {
  try { return (ca.overprintStroke === true); } catch (e) { return false; }
}
// v8.3: 叠印样本的色值说明——复用 pfInkSum 的 desc(CMYK 四色 / K 灰 / RGB / 专色),
//   拿不到就退化成 typename(如 PatternColor),再不行给 "(无)"。
function pfOvpDesc(c) {
  if (!c) return "(无)";
  try { var o = pfInkSum(c); if (o && o.desc) return o.desc; } catch (e) {}
  try { if (c.typename) return String(c.typename); } catch (e2) {}
  return "(无)";
}

// v7.8: 采样池——同一个"值"只占 1 条,条数上限 cap;同值再出现时只累加它的 n。
//   为什么:前端拿到 5 条原始样本后会把重复的合并成一行并加 " ×n",
//   若池里 5 条里有重复,合并后就不足 5 行了(雪糕:v7.7 上线后 "只列出了 4 个,我想显示 5 个")。
//   改成"按不同值收"后,5 条 = 5 个不同色值 = 5 行;且 n 是**文档全量真值**,
//   不受采样池大小限制(原来 ×n 只统计池内条数,同色 >5 个就会少报)。
//   key 由调用方给(色值 + 填充/描边 + 名称 + 来源),与前端合并用的分组键保持一一对应。
//   注意: 池满后再出现的**新**值直接丢弃(不显示也不计数)——它由块标题的总数与前端截断提示兜住。
function pfSampleAdd(list, rec, key, cap) {
  for (var i = 0; i < list.length; i++) {
    if (list[i]._k === key) { list[i].n++; return; }
  }
  if (list.length < cap) { rec._k = key; rec.n = 1; list.push(rec); }
}

// v7.9: 采样池"只留最值前 cap 个"—— dir<0 留最大(油墨总量,从高到低),dir>0 留最小(图片 ppi,从低到高)。
//   与 pfSampleAdd 一样按 key 去重(n 累加全量次数),但池满后比的是 rec[field]:
//   不如池内最差的那条就直接丢弃,更优则挤掉最差的、按序插入。
//   列表**始终保持有序**,所以前端按数组顺序渲染即可,不必再排。
//   为什么要这个: 原来"前 5 条"是"树遍历里最先遇到的 5 个"(= 文档顺序,与严重程度无关);
//   改成 top-K 后,列出的才是真正最严重的 5 个,而且有顺序。
//   ⚠ 每类各自取 top-5(文字/图形是两个独立的 stat),前端会把两者合并后再全局排一次。
function pfSampleAddTop(list, rec, key, cap, field, dir) {
  var i, j;
  for (i = 0; i < list.length; i++) {
    if (list[i]._k === key) { list[i].n++; return; }
  }
  if (list.length >= cap) {
    var last = list[list.length - 1];
    if (dir < 0 ? rec[field] <= last[field] : rec[field] >= last[field]) return;
    list.pop();
  }
  rec._k = key; rec.n = 1;
  for (j = 0; j < list.length; j++) {
    if (dir < 0 ? rec[field] > list[j][field] : rec[field] < list[j][field]) break;
  }
  list.splice(j, 0, rec);
}

// 统一返回出口: Base64 编码(仅含字母数字 +/ =,任何传输层都无法破坏)
function pfUtf8Bytes(str) {
  var bytes = [];
  for (var i = 0; i < str.length; i++) {
    var c = str.charCodeAt(i);
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) {
      bytes.push(0xC0 | (c >> 6));
      bytes.push(0x80 | (c & 0x3F));
    } else if (c < 0xD800 || c >= 0xE000) {
      bytes.push(0xE0 | (c >> 12));
      bytes.push(0x80 | ((c >> 6) & 0x3F));
      bytes.push(0x80 | (c & 0x3F));
    } else {
      var c2 = str.charCodeAt(++i);
      var cp = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00);
      bytes.push(0xF0 | (cp >> 18));
      bytes.push(0x80 | ((cp >> 12) & 0x3F));
      bytes.push(0x80 | ((cp >> 6) & 0x3F));
      bytes.push(0x80 | (cp & 0x3F));
    }
  }
  return bytes;
}

function pfBase64(str) {
  var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var bytes = pfUtf8Bytes(str);
  var out = "";
  var i = 0;
  while (i < bytes.length) {
    var b1 = bytes[i++];
    var b2 = (i < bytes.length) ? bytes[i++] : -1;
    var b3 = (i < bytes.length) ? bytes[i++] : -1;
    var has2 = (b2 !== -1), has3 = (b3 !== -1);
    var n = (b1 << 16) | ((has2 ? b2 : 0) << 8) | (has3 ? b3 : 0);
    out += chars.charAt((n >> 18) & 63);
    out += chars.charAt((n >> 12) & 63);
    out += has2 ? chars.charAt((n >> 6) & 63) : "=";
    out += has3 ? chars.charAt(n & 63) : "=";
  }
  return out;
}

function pfReturn(res) {
  try { res.build = PF_BUILD; } catch (e) {}
  return pfBase64(pfStringify(res));
}

// v8.24: 单次检查诊断追加写 %TEMP%/pf_run_diag.txt —— 供外部直接读取页脚细分耗时,
//   不必手抄面板文字;仅追加一行,失败静默(绝不影响检查本身)。
function pfRunDiag(line) {
  try {
    var f = new File(Folder.temp.fsName + "/pf_run_diag.txt");
    if (f.open("a")) { f.writeln(new Date().toString() + " build=" + PF_BUILD + " " + line); f.close(); }
  } catch (eRD) {}
}

// v8.27: 导出 PDF 诊断追加写 %TEMP%/pf_pdf_diag.txt,失败静默
function pfPdfDiag(line) {
  try {
    var f = new File(Folder.temp.fsName + "/pf_pdf_diag.txt");
    if (f.open("a")) { f.writeln(new Date().toString() + " build=" + PF_BUILD + " " + line); f.close(); }
  } catch (ePD) {}
}

// ============================================================
// v8.11: 分辨率列表悬停色块 —— 按检查时记录的坐标,临时画一个半透明矩形
// ============================================================
// 不用持久 id/选中对象: AI 的 PageItem 没有可靠 id,而色块只需覆盖坐标位置。
// 色块创建在文档层最上方,不受剪切蒙版裁切 —— 正是"看这张图在哪"的效果。
var PF_HOVER_NAME = "__PF_HOVER_RECT__";
var PF_HOVER_SEQ = 0; // 前端请求序号;小的(过期)请求直接丢弃,防鼠标快速划过时回调乱序
var PF_HOVER_OBJ = null; // v8.25: 缓存色块对象引用,清理 O(1)

// 清残留(重新检查 / 动作执行 / 面板卸载时调用;失败静默)
// seq 省略 = 内部强制清理;给了则丢弃比当前序号更早的请求
// v8.25: 实测(test-1.ai)旧实现每次检查无条件遍历 doc.pageItems + app.redraw() 耗 34086ms,
//   占准备阶段 99.99%。色块只由 pfHoverMarkImpl 创建并缓存在 PF_HOVER_OBJ,
//   直接 O(1) 删除;无缓存即无残留,不遍历、不 redraw。
function pfClearHoverMark(seq, skipRedraw) {
  if (seq !== undefined && seq !== null && seq !== "") {
    var sq = Number(seq);
    if (!isNaN(sq)) {
      if (sq < PF_HOVER_SEQ) return pfReturn({ ok: true, stale: true });
      PF_HOVER_SEQ = sq;
    }
  }
  if (PF_HOVER_OBJ) {
    var removed = false;
    try { PF_HOVER_OBJ.remove(); removed = true; } catch (eObj) {}
    PF_HOVER_OBJ = null;
    if (removed && !skipRedraw) { try { app.redraw(); } catch (eR0) {} }
  }
  return pfReturn({ ok: true });
}

// v8.25: 排障已完成,移除 v8.12 的 %TEMP%/pf_hover_diag.txt 每次同步写盘
function pfHoverMark(bounds, kind, seq) {
  return pfHoverMarkImpl(bounds, kind, seq);
}

// v8.14: bounds 是 AI 原生 visibleBounds = [left, top, right, bottom](Y 轴向上,top > bottom)。
//   旧版注释误写成 [top,left,bottom,right] 并按 bot>top 校验 ⇒ 每次都判"图片位置无效",
//   色块从未创建。现按原生顺序解析,rectangle(top,left,w,h) 中 h = top-bot。
// kind = "low"(红) / "high"(黄);seq = 前端请求序号
function pfHoverMarkImpl(bounds, kind, seq) {
  var res = { ok: false };
  if (seq !== undefined && seq !== null && seq !== "") {
    var s = Number(seq);
    if (!isNaN(s)) {
      if (s < PF_HOVER_SEQ) return pfReturn({ ok: true, stale: true });
      PF_HOVER_SEQ = s;
    }
  }
  try {
    if (app.documents.length === 0) { res.error = "当前没有打开的文档。"; return pfReturn(res); }
    pfClearHoverMark(undefined, true); // 同一时刻只保留一个色块;省掉创建前的 redraw
    var doc = app.activeDocument;
    var left = Number(bounds[0]), top = Number(bounds[1]);
    var right = Number(bounds[2]), bot = Number(bounds[3]);
    if (!(right > left && top > bot)) { res.error = "图片位置无效。"; return pfReturn(res); }
    // 活动图层锁定/隐藏时,退到任一未锁定且可见的图层;坐标是文档全局的,放哪层都能覆盖目标
    // 找一个可绘制图层;全锁定时临时解锁活动图层(画完恢复),不因锁定而静默失败
    var ly = null, unlockTmp = null;
    try { ly = doc.activeLayer; } catch (eL0) {}
    if (!ly || ly.locked || !ly.visible) {
      var lys = doc.layers;
      for (var li = 0; li < lys.length; li++) {
        try { if (!lys[li].locked && lys[li].visible) { ly = lys[li]; break; } } catch (eL1) {}
      }
      if (!ly) ly = doc.activeLayer;
    }
    if (!ly) { res.error = "没有可绘制的图层。"; return pfReturn(res); }
    if (ly.locked) { try { ly.locked = false; unlockTmp = ly; } catch (eU) {} }
    var rect = null;
    try { rect = ly.pathItems.rectangle(top, left, right - left, top - bot); }
    catch (eRect) { res.error = "创建色块失败: " + String(eRect); return pfReturn(res); }
    rect.name = PF_HOVER_NAME;
    PF_HOVER_OBJ = rect; // v8.25: 缓存引用供 O(1) 清理
    rect.stroked = false;
    rect.opacity = 45;
    // v8.12: 颜色必须匹配文档色彩空间 —— CMYKColor 填进 RGB 文档会抛错,
    //   这是此前"点了没反应"的最可能原因(错误被前端空回调吞掉)。
    var col = null;
    try {
      if (doc.documentColorSpace === DocumentColorSpace.RGB) {
        col = new RGBColor();
        if (kind === "high") { col.red = 255; col.green = 200; col.blue = 0; }
        else { col.red = 255; col.green = 60; col.blue = 60; }
      } else {
        col = new CMYKColor();
        if (kind === "high") { col.cyan = 0; col.magenta = 12; col.yellow = 95; col.black = 0; }
        else { col.cyan = 0; col.magenta = 100; col.yellow = 100; col.black = 0; }
      }
      rect.fillColor = col;
    } catch (eCol) {
      try { var cg = new CMYKColor(); cg.cyan = 0; cg.magenta = 0; cg.yellow = 0; cg.black = 40; rect.fillColor = cg; } catch (eCol2) {}
    }
    try { rect.zOrder(ZOrderMethod.BRINGTOFRONT); } catch (eZ) {}
    if (unlockTmp) { try { unlockTmp.locked = true; } catch (eRelock) {} }
    // 关键: CEP 面板操作时 AI 窗口可能不是活动窗口,不强制重绘就看不到色块
    try { app.redraw(); } catch (eR) {}
    res.ok = true;
  } catch (err) {
    res.error = "显示色块失败: " + String(err);
  }
  return pfReturn(res);
}

// ============================================================
// 字体可用性探测(全局,跨多次检查复用)
// v8.5 起: 由"全表快照"改为"**按需探测**"为主。
//   背景: app.textFonts 可能上千条,旧实现在重建时逐条读 name+family+style
//   (3×N 次跨桥,真机 N≈1810 ⇒ 可达 1~3 秒);但缺失判定只针对"文档实际出现的
//   字体名"(去重后通常 5~30 个) ⇒ 只需对这 K 个名按需 getByName。
// 三重保险(正确性优先):
//   ① 自检: 用 app.textFonts[0].name(必然存在)试 getByName;
//      命中才启用按需探测,否则自动回退全表快照(= 老行为)。
//   ② 兜底: 某个名"探测查不到"时,先建一次全表快照仲裁,防名字不匹配误报缺失。
//   ③ 失效: app.textFonts.length 变化(装/删字体)时清空探测缓存并重新自检,
//      与 v5.8 "数量变化才重建"的语义一致。
// v5.8 沿革: 旧实现只在脚本加载时建一次表,jsxReady 优化后脚本不再重载 ⇒
//   中途装/激活字体后缓存永不更新、一直误报缺失;故改为每次检查比对 length。
// ============================================================
var __pfSysFonts = {};             // name -> {f,s,ph}: 按需探测命中 / 全表快照 都写这里
var __pfSysFontCount = -1;         // 全表快照对应的 textFonts.length
var __pfSysFontsReady = false;     // 全表快照是否可用(空表会把所有字体误报成缺失)
var __pfFontProbe = {};            // name -> meta(命中) / null(确认查不到)
var __pfFontCount = -1;            // 上次比对时的 textFonts.length(变化 ⇒ 缓存作废)
var __pfProbeOn = false;           // 是否启用按需探测(自检通过才 true)
var __pfProbeChecked = false;      // 自检只做一次(会话内)
var __pfProbeFallbackDone = false; // 全表兜底仲裁只做一次(会话内)

function pfEnsureFontTable() {
  var n = -1;
  try { n = app.textFonts.length; } catch (eFcnt) { return; }
  if (__pfSysFontCount === n) return; // 数量未变,复用缓存
  __pfSysFontCount = n;
  // 读取失败(length 拿不到)时标记不可用: 空表会把所有字体误报成"缺失",
  // 宁可本次跳过缺失字体检测,也不给出错误结论(v3.3)
  __pfSysFontsReady = (n > 0);
  __pfSysFonts = {};
  try {
    for (var fi = 0; fi < n; fi++) {
      try {
        var sfn = app.textFonts[fi].name;
        if (sfn) {
          // v5.12: 同步记录 family/style(重建时才读,均摊成本;缺失字体占位条目
          // 这两项通常为空,是与真实安装字体区分的关键特征)
          var sfMeta = { f: "", s: "", ph: false };
          try { sfMeta.f = String(app.textFonts[fi].family || ""); } catch (ef1) {}
          try { sfMeta.s = String(app.textFonts[fi].style || ""); } catch (ef2) {}
          // v5.13: 占位条目标记——AI 为文档缺失字体临时挂的条目没有 style,
          // 且 family 为空或直接等于字体名;真实安装的字体 style 至少是 Regular
          sfMeta.ph = (sfMeta.s === "" && (sfMeta.f === "" || sfMeta.f === sfn));
          __pfSysFonts[sfn] = sfMeta;
        }
      } catch (efs) {}
    }
  } catch (efc) {}
  // 构建后校验: 表仍为空(逐条读取全失败/中途异常)则视为不可用,避免半表全量误报(v3.4)
  if (__pfSysFontsReady) {
    __pfSysFontsReady = false;
    for (var fk in __pfSysFonts) { __pfSysFontsReady = true; break; }
  }
}

// v8.5: 自检 —— app.textFonts[0].name 必然存在,试 getByName 能否按 name 命中。
//   命中 ⇒ 按需探测可用;未命中 / 抛异常 / 无该方法 ⇒ 判定不可用,回退全表快照。
function pfProbeSelfCheck() {
  __pfProbeChecked = true;
  __pfProbeOn = false;
  try {
    if (typeof app.textFonts.getByName !== "function") return;
    var n0 = app.textFonts[0].name;
    if (!n0) return;
    __pfProbeOn = (app.textFonts.getByName(n0) != null);
  } catch (eSC) { __pfProbeOn = false; }
}

// v8.5: 按需探测单个字体名。命中 ⇒ 写入 __pfSysFonts 并返回 true;
//   查不到 ⇒ 先做一次全表快照仲裁(兜底,防"名字与 getByName 不匹配"误报缺失),
//   仲裁后仍无该名才返回 false(确属缺失)。
function pfProbeFont(n) {
  if (Object.prototype.hasOwnProperty.call(__pfSysFonts, n)) return true;
  if (!__pfProbeOn) return false;
  if (Object.prototype.hasOwnProperty.call(__pfFontProbe, n)) {
    var hit = __pfFontProbe[n];
    if (hit) { __pfSysFonts[n] = hit; return true; }
  } else {
    var meta = null;
    try {
      var tf = app.textFonts.getByName(n);
      if (tf) {
        var f = "", s = "";
        try { f = String(tf.family || ""); } catch (e1) {}
        try { s = String(tf.style || ""); } catch (e2) {}
        meta = { f: f, s: s, ph: (s === "" && (f === "" || f === n)) };
      }
    } catch (eG) { meta = null; }
    __pfFontProbe[n] = meta;
    if (meta) { __pfSysFonts[n] = meta; return true; }
  }
  // 兜底:探测查不到 ⇒ 建一次全表快照再仲裁(会话内只做一次)
  if (!__pfProbeFallbackDone) {
    __pfProbeFallbackDone = true;
    pfEnsureFontTable();
    if (Object.prototype.hasOwnProperty.call(__pfSysFonts, n)) return true;
  }
  return false;
}

// v8.5: 统一入口 —— textFonts.length 变化时清缓存并重新自检;
//   仅当按需探测不可用时才退回"全表快照"(老行为)。
function pfEnsureFonts() {
  var n = -1;
  try { n = app.textFonts.length; } catch (eC) { return; }
  if (__pfFontCount === n) return;   // 数量未变:缓存仍有效
  __pfFontCount = n;
  // 字体数变了(装/删字体) ⇒ 探测缓存 + 全表快照全部作废,重新自检
  __pfFontProbe = {};
  __pfProbeFallbackDone = false;
  __pfSysFonts = {};
  __pfSysFontCount = -1;
  __pfSysFontsReady = false;
  if (!__pfProbeChecked) pfProbeSelfCheck();
  if (!__pfProbeOn) pfEnsureFontTable();
}

pfEnsureFonts(); // 脚本加载时探测首表

// v5.13/v8.5: 缺失判定统一出口——不在表里/查不到,或表里只有占位条目
// (AI 为文档缺失字体临时挂的假条目,见 ph 标记),都算缺失。
// v8.5: 按需探测模式下先确保该名字已探测(探测内部含"查不到 ⇒ 全表兜底仲裁")。
function pfIsFontMissing(n) {
  if (!n || n === "(混合字体)") return false;
  var meta = __pfSysFonts[n];
  if (__pfProbeOn && !meta) { if (pfProbeFont(n)) meta = __pfSysFonts[n]; }
  if (!meta) return true;
  if (meta.ph) return true;
  // v8.4: 第二判据"切分痕迹"——AI 为文档缺失字体伪造的占位条目,其 family/style 恰好是
  // 字体名在首个连字符处硬切出来的: style=连字符后段, family=前段(连字符→空格)+空格+后段。
  // 旧 ph 判据(style 为空且 family 空/等于名)对"名中带连字符的缺失字体"整类漏报,
  // 而真实安装字体的 family 取自真实 name table(如"阿里妈妈方圆体 VF"),不会命中此式。
  // 真机实测(1810 字体):命中 1、误报 0。
  var i = n.indexOf("-");
  if (i >= 0) {
    var tail = n.substring(i + 1);
    if (meta.s === tail && meta.f === (n.substring(0, i) + " " + tail)) return true;
  }
  return false;
}

// v5.6: 文档指纹(名称+路径),供前端在面板获得焦点时判断用户是否切换了文档,
// 切换则自动重新检查(轻量探测,只读 name/path 两个属性)
function pfDocKey() {
  var res = { ok: false };
  try {
    if (app.documents.length === 0) { res.key = "(无文档)"; res.ok = true; return pfReturn(res); }
    var doc = app.activeDocument;
    var p = "";
    try { p = doc.path.fsName; } catch (e) { p = "(未保存)"; }
    res.key = doc.name + "|" + p;
    res.ok = true;
  } catch (err) { res.error = String(err); }
  return pfReturn(res);
}

// ============================================================
// 主检查入口(单遍扫描)
// ============================================================
// v8.7: 六卡检查开关 —— c1~c6 对应卡 ①画板出血 ②隐藏 ③字体 ④嵌入 ⑤分辨率 ⑥油墨叠印描边。
//       缺省(undefined)= 开,兼容旧调用 runPreflight(); 0 / false / "0" = 关。
function pfCkOn(v) { return !(v === 0 || v === false || v === "0"); }

// v8.7.6(实验②修正): 用集合自带 every() 迭代,由宿主内部逐个递交对象,免 items[ii]
//   每次 ~0.25ms 的索引开销(实测占遍历 70%)。8.7.5 用 typeof==="function" 检测在
//   真实 AI 上判 false(集合无此方法,或 ExtendScript 对宿主成员返回 typeof "unknown"
//   的怪癖)。v8.7.6 放宽为"成员非空即试",调不起来再回退。
//   返回 true = every 正常走满;false = 走不起来(调用方回退索引循环,且一个对象都没
//   消费过,不存在重复访问);抛出 = 回调中途异常 / 没走满(宿主吞异常) → 交调用方原有
//   的 eLi / eGk 异常路径处理,行为与旧索引循环一致。
function pfEvery(col, limit, fn) {
  var m;
  try { m = col.every; } catch (e0) { return false; } // 访问成员本身可能抛错
  if (m == null) return false;                        // 没有 every 方法
  var cnt = 0, ran = false;
  try {
    col.every(function (el) { cnt++; ran = true; fn(el); return true; }); // 恒 true:false 会中断
  } catch (e1) {
    if (!ran) return false; // 有成员但调不起来(非函数) → 回退,消费为 0 无重复访问
    throw e1;               // 回调真异常 → 与旧索引循环一样向外抛
  }
  if (cnt !== limit) throw new Error("every 未走满"); // 宿主吞异常/提前中断 ⇒ 按异常处理
  return true;
}

// v8.8: 有效 PPI = 72 / 矩阵基向量模长(与旋转/斜切角度无关)。
//   原为 runPreflight 内部函数(仅卡⑤用),现提出顶层 —— 检查(resoCheck)与
//   "降到 600"动作(pfResampleImages)共用同一口径,避免两处实现漂移。
var PF_RESO_HIGH = 610; // 有效 PPI 超过此值才纳入"降到 600"处理(600~610 容差不动,重采样有 ±1 舍入)
function pfPpiOf(item) {
  try {
    var m = item.matrix;
    // 缩放因子取矩阵基向量模长: x轴→(A,B), y轴→(C,D)。
    // 旧实现只看 A/D 轴向分量,旋转45°时真实 212ppi 会被高估成约 300ppi 判为达标(漏检);
    // 模长与旋转/斜切角度无关,任意角度下结果稳定(v3.3 修正)
    var sx = Math.sqrt(m.mValueA * m.mValueA + m.mValueB * m.mValueB);
    var sy = Math.sqrt(m.mValueC * m.mValueC + m.mValueD * m.mValueD);
    if (sx < 0.0001 || sy < 0.0001) return -1;
    // v8.1: 返回**原值**(不再 Math.round)。旧版在这里提前取整,299.6ppi 被当成 300
    //   ⇒ 恰好卡在阈值上时判为"达标"而漏报;改由前端显示时再取整(与油墨总量同一口径)。
    return Math.min(72 / sx, 72 / sy); // 取较小值,保守
  } catch (e) { return -1; }
}

// v8.15: 非本机图稿(NonNativeItem)统计 —— 卡④用文档级集合,不进树遍历。
//   根因: visitItem 的类型白名单只有 7 类(t1130),NonNativeItem 命中 cat=="" 直接 return,
//   所以树遍历扫不到它。改走 doc.nonNativeItems(Adobe 官方集合,与 pfCountAllLinks 同口径)。
//   口径: 与卡④一致只计可见对象(自身/祖先组 hidden 或图层 visible===false 跳过)。
//   返回 { count: 可见数, hidden: 隐藏数, names: 前 5 个名称 }
function pfNonNativeOf(doc) {
  var out = { count: 0, hidden: 0, names: [] };
  try {
    var col = doc.nonNativeItems;
    if (!col) return out;
    var lim = col.length;
    for (var i = 0; i < lim; i++) {
      var it = null;
      try { it = col[i]; } catch (eI) { continue; }
      if (!it) continue;
      var isH = false;
      try { if (it.hidden === true) isH = true; } catch (eH) {}
      if (!isH) {
        var p = null;
        try { p = it.parent; } catch (eP) {}
        var guard = 0;
        while (p && guard++ < 64) {
          var tn = "";
          try { tn = p.typename; } catch (eT) {}
          if (tn === "Layer") {
            try { if (p.visible === false) isH = true; } catch (eL) {}
            break;
          }
          try { if (p.hidden === true) isH = true; } catch (eG) {}
          try { p = p.parent; } catch (ePP) { break; }
        }
      }
      if (isH) { out.hidden++; continue; }
      out.count++;
      if (out.names.length < 5) {
        var nm = "";
        try { nm = String(it.name || ""); } catch (eN) {}
        out.names.push(nm || ("(非本机图稿 " + out.count + ")"));
      }
    }
  } catch (e0) {}
  return out;
}

function runPreflight(c1, c2, c3, c4, c5, c6) {
  var res = { ok: false };
  try {
    // v8.7: 各卡的门控开关,遍历里按它跳过对应工作(关闭的卡完全不读其依赖的属性)
    var CK = {
      ab: pfCkOn(c1), hd: pfCkOn(c2), ft: pfCkOn(c3),
      im: pfCkOn(c4), rs: pfCkOn(c5), ik: pfCkOn(c6)
    };
    var allOff = !CK.ab && !CK.hd && !CK.ft && !CK.im && !CK.rs && !CK.ik;
    // v8.7.1: 诊断计时 —— 页脚显示耗时分解与访问数,用来核实"关掉的卡真的没扫"
    var t0 = new Date().getTime();
    var mFont = 0, mClear = 0; // v8.24: 准备阶段细分计时
    if (!allOff) {
      var tF0 = new Date().getTime();
      pfEnsureFonts(); // v8.5: 每次检查前同步(数量变化才重探/重建),中途激活/安装的字体不再漏识别
      mFont = new Date().getTime() - tF0;
    }
    if (app.documents.length === 0) {
      res.error = "当前没有打开的文档，请先打开需要检查的 AI 文件。";
      return pfReturn(res);
    }
    var doc = app.activeDocument;
    var tC0 = new Date().getTime();
    pfClearHoverMark(); // v8.11: 重新检查时清掉上一轮残留的 hover 色块
    mClear = new Date().getTime() - tC0;
    res.ok = true;
    res.docName = doc.name;
    try { res.docPath = doc.path.fsName; } catch (e0) { res.docPath = "(文档尚未保存)"; }

    // v8.7: 六卡全关 ⇒ 不读画板、不进树遍历,直接回一份空结果(毫秒级返回)。
    //   空结构与"扫描后各卡的默认值"同形,前端对关闭的卡只渲染占位,不会读到 undefined。
    if (allOff) {
      res.artboards = [];
      res.activeArtboard = 1;
      res.colorMode = "CMYK";
      res.hidden = { layerCount: 0, itemCount: 0, layerNames: [], truncated: false };
      res.fonts = { totalText: 0, outlined: true, names: [], truncated: false, missingFonts: [] };
      res.tiny = { count: 0, badCount: 0, samples: [] };
      res.hiddenText = { count: 0, missingCount: 0, truncated: false };
      res.images = { linked: [], linkedCount: 0, embeddedCount: 0, missingCount: 0,
                     nonNative: [], nonNativeCount: 0, nonNativeHidden: 0, truncated: false };
      res.resolution = { total: 0, lowCount: 0, okCount: 0, samples: [], truncated: false };
      res.symbols = { count: 0, scanned: 0 };
      res.black = {
        text: { ok: 0, warn: 0, bad: 0, rgb: 0, spot: 0, mixed: 0, warnSamples: [], badSamples: [] },
        path: { ok: 0, warn: 0, bad: 0, rgb: 0, spot: 0, mixed: 0, warnSamples: [], badSamples: [], truncated: false, thin: 0, thinSamples: [] },
        light: { count: 0, samples: [] },
        overprint: { count: 0, samples: [] }
      };
      res.bleed = { supported: false, artboards: [] };
      res.diag = { ms: { pre: new Date().getTime() - t0, walk: 0, ht: 0, miss: 0,
                         total: new Date().getTime() - t0 }, ticks: {}, vis: {},
                   split: { bleed: 0, ink: 0, pruned: 0 },
                   fine: { type: 0, hid: 0, coll: 0, idx: 0 },
                   ev: { l: 0, g: 0 } };
      return pfReturn(res);
    }

    // ---------- 1. 画板尺寸 ----------
    var boards = [];
    var abRects = []; // 各画板 rect(v3.4: 供出血逐画板测量)
    var abBleed = []; // 各画板四向最大超出(pt) + 是否有内容
    var activeIdx = 0;
    try { activeIdx = doc.artboards.getActiveArtboardIndex(); } catch (e1) {}
    var abs = doc.artboards; // v8.7.4: 集合取一次,循环里不再重读 doc.artboards
    for (var i = 0; i < abs.length; i++) {
      var abObj = abs[i];
      var r = abObj.artboardRect; // [left, top, right, bottom] pt
      abRects.push(r);
      abBleed.push({ top: 0, bottom: 0, left: 0, right: 0, hasContent: false });
      var wMm = (r[2] - r[0]) * PT2MM;
      var hMm = (r[1] - r[3]) * PT2MM;
      boards.push({ name: abObj.name, w: pfRound(wMm), h: pfRound(hMm) });
    }
    res.artboards = boards;
    res.activeArtboard = activeIdx + 1;

    // ---------- 1b. 实际出血(实测) ----------
    // 注: 文档设置出血(documentBleedOffset)前端已不再展示,且 Adobe 脚本接口
    //     对已打开文档读取不可靠(官方确认的已知限制),v3.5 起不再读取,
    //     统一以"实际出血"(内容超出画板的实测值)为准。旧实现见 v3.3/v3.4 备份。
    var bleed = { supported: false, artboards: [] };

    // (B) 实际出血: 测量内容超出各画板边缘的最大距离(每画板独立,v3.4)
    //     v3.7 起测量在"图层→组→对象"树遍历中进行,不再依赖文档级扁平集合
    function measureItem(gb) {
      if (!gb || gb.length < 4) return;
      for (var bi = 0; bi < abRects.length; bi++) {
        var arB = abRects[bi], stB = abBleed[bi];
        if (gb[2] < arB[0] || gb[0] > arB[2] || gb[1] < arB[3] || gb[3] > arB[1]) continue; // 不重叠
        stB.hasContent = true;
        var oTop    = gb[1] - arB[1];
        var oBottom = arB[3] - gb[3];
        var oLeft   = arB[0] - gb[0];
        var oRight  = gb[2] - arB[2];
        if (oTop > stB.top) stB.top = oTop;
        if (oBottom > stB.bottom) stB.bottom = oBottom;
        if (oLeft > stB.left) stB.left = oLeft;
        if (oRight > stB.right) stB.right = oRight;
      }
    }

    // 出血测量(v3.7): 可见性由树遍历上下文保证——隐藏图层/隐藏组的子树根本
    // 不会到达这里,对象自身 hidden 已在 visitItem 排除,无需再沿 parent 链
    // 向上检查;bounds 先行做重叠预测试(纯算术),任一重叠才读 guides。
    function bleedOf(it, checkGuides) {
      if (!CK.ab) return; // v8.7: 卡①关 ⇒ 跳过每对象出血实测(卡①唯一的逐对象开销)
      var tB0 = new Date().getTime(); // v8.7.2: 诊断 —— 累计进 tBleed(页脚"出血/油墨/其他"分解)
      var gb = null;
      try { gb = it.geometricBounds; } catch (ebg) { gb = null; }
      if (gb && gb.length >= 4) {
        var anyOverlap = false;
        for (var bq = 0; bq < abRects.length; bq++) {
          var aq = abRects[bq];
          if (!(gb[2] < aq[0] || gb[0] > aq[2] || gb[1] < aq[3] || gb[3] > aq[1])) { anyOverlap = true; break; }
        }
        if (anyOverlap) {
          var isGuide = false;
          if (checkGuides) { try { isGuide = (it.guides === true); } catch (eig) {} }
          if (!isGuide) measureItem(gb);
        }
      }
      tBleed += new Date().getTime() - tB0;
    }

    // ---------- 2. 色彩模式 ----------
    res.colorMode = (doc.documentColorSpace === DocumentColorSpace.CMYK) ? "CMYK" : "RGB";

    // ---------- 2b. 隐藏对象检查 ----------
    var hidden = { layerCount: 0, itemCount: 0, layerNames: [], truncated: false };
    // v8.1: 主遍历是否见过"隐藏节点"(隐藏图层/隐藏组/隐藏对象)。
    //   没见过 ⇒ 文档里不可能有隐藏文字 ⇒ 跳过下面那次文档级 textFrames 全量扫描。
    //   ⚠ 只在"确认没有隐藏内容"时为 false;任何读取异常都保守置 true(宁可多扫,不可漏报)。
    var sawHidden = false;

    function checkLayerVisible(layer) {
      try {
        if (layer.visible === false) {
          hidden.layerCount++;
          if (hidden.layerNames.length < 5) hidden.layerNames.push(layer.name || "(未命名图层)"); // v5.19: 10→6; v6.5: →5(列表统一"仅列前 5")
        }
      } catch (ehl) {}
      try {
        var subL = layer.layers;
        var scLim = subL.length; // v8.7.4: 长度提到循环外
        for (var si = 0; si < scLim; si++) checkLayerVisible(subL[si]);
      } catch (ehl2) {}
    }
    // v8.7: 卡②关 ⇒ 跳过这次文档级图层可见性补扫(逐层读 visible/name)
    if (CK.hd) try {
      var allLayers = doc.layers;
      var alLim = allLayers.length; // v8.7.4: 长度提到循环外
      for (var liH = 0; liH < alLim; liH++) checkLayerVisible(allLayers[liH]);
    } catch (ehl3) {}

    // 隐藏"对象"统计: v3.7 起随树遍历顺带统计(每类独立配额 underQuota),
    // 不再用文档级扁平集合;隐藏图层/隐藏组的子树整棵跳过,不再逐个读取。
    res.hidden = hidden;
    var tSetup = new Date().getTime(); // v8.7.1: 诊断 —— 画板/色彩模式/图层可见性补扫 耗时

    // ============================================================
    // 3~5. 树遍历引擎(v3.7): 图层→组→对象 一次递归走完
    // 取代旧版 8 个文档级扁平集合分别扫描的模式:
    //   ① 隐藏图层/隐藏组的整棵子树直接跳过,内部对象一个属性都不读
    //     (含大量隐藏图层/备用方案/历史版本的客户文件提速明显);
    //   ② 可见性沿树向下传递,不再逐对象沿 parent 链向上爬;
    //   ③ 每类对象独立扫描配额(underQuota),大文档统计不再偏科。
    // 口径修正(与旧版的差异):
    //   · 隐藏内容不计入油墨/字体/分辨率统计(不输出的内容不参与印刷);
    //   · 复合路径按 1 个对象统计油墨(取首组件色;旧版每个组件各计一次);
    //   · 隐藏图层上的文本框不计入文本总数与缺失字体检测。
    // 注: Layer.pageItems / GroupItem.pageItems 均只含直接子项(不穿透组),
    //     递归进组即可覆盖全部对象,不会重复访问;复合路径按整体处理,
    //     不下钻其组件 pathItems(组件会重复计色)。
    // ============================================================

    // ---------- 字体 + 油墨 数据结构 ----------
    var fonts = { totalText: 0, outlined: false, names: [], truncated: false, missingFonts: [] };
    // v5.15: 极小字号(<6pt)统计,样本带文字内容
    // v6.8: badCount = 其中 <5pt 的重度计数,嵌套在 count 之内
    var tiny = { count: 0, badCount: 0, samples: [] };
    var seen = {};

    // 油墨总量规则: total < 220 无问题; 220 ~ 300 偏重(黄); > 300 超标(红)
    var INK_OK = 220, INK_WARN = 300;
    // v6.2: 样本一律结构化,由前端拼装(便于按"问题类型"分组、加 [文字]/[图形] 标签、合并重复描边)
    //   badSamples/warnSamples: [{name, where, desc, total}]
    //   thinSamples: [{mm, name}]   light.samples: [{src, where, desc, name}]
    var black = {
      text: { ok: 0, warn: 0, bad: 0, rgb: 0, spot: 0, mixed: 0, warnSamples: [], badSamples: [] },
      path: { ok: 0, warn: 0, bad: 0, rgb: 0, spot: 0, warnSamples: [], badSamples: [], truncated: false,
              thin: 0, thinSamples: [] },   // 描边过细(仅图形)
      light: { count: 0, samples: [] },     // 色值极浅(文字+图形)
      // v8.3: 叠印——文字(字符级) + 图形(pageItem 级) 共用一个池,count 为全量真值
      overprint: { count: 0, samples: [] }
    };

    // 按阈值归类,并记录样本(v5.6/B2: 文字/路径各自独立)
    // v7.8: 样本改为"按不同色值收"—— 同值只占 1 条、n 累加全量次数(见 pfSampleAdd)
    // v7.9: 改为 top-5 —— 只留**油墨总量最高的 5 条**,并按总量从高到低排好
    // name: 文字片段或对象名(带引号,可为空); where: "填充"/"描边"
    function inkBucket(stat, cls, name, where) {
      if (cls.total >= 0) {
        var rec = { name: name || "", where: where || "填充", desc: cls.desc, total: cls.total };
        var scKey = cls.desc + "|" + rec.where + "|" + rec.name;
        if (cls.total > INK_WARN) {
          stat.bad++;
          pfSampleAddTop(stat.badSamples, rec, scKey, SAMPLE_CAP, "total", -1);
        } else if (cls.total >= INK_OK) {
          stat.warn++;
          pfSampleAddTop(stat.warnSamples, rec, scKey, SAMPLE_CAP, "total", -1);
        } else {
          stat.ok++;
        }
      } else if (cls.type === "rgb") {
        stat.rgb++;
      } else if (cls.type === "spot") {
        stat.spot++;
      } else if (cls.type === "mixed") {
        stat.mixed++;
      }
    }

    // v8.3: 叠印采样——文字/图形共用一个池,按"来源+填充/描边+色值+名称"去重(同值 ×n)。
    //   与 light 池同款:count 是文档全量真值,SAMPLE_CAP 只截采样池条数。
    function pfOvpAdd(src, where, desc, name) {
      black.overprint.count++;
      pfSampleAdd(black.overprint.samples,
        { src: src, where: where, desc: desc, name: name },
        src + "|" + where + "|" + desc + "|" + name, SAMPLE_CAP);
    }

    function scanPathInk(pi) {
      var tI0 = new Date().getTime(); // v8.7.2: 诊断 —— 累计进 tInk
      var bp = black.path;
      var nm = pfObjName(pi);
      // v8.5: stroked / fillColor / strokeColor 各读一次后复用 —— 原实现 stroked 读 3 次
      //   (油墨/细描边/极浅各一次)、两个色句柄各读 2 次;同一个色对象一次读出 ink+light。
      var stk = false;
      try { stk = (pi.stroked === true); } catch (e0) {}
      var fc = null, sc = null;
      try { fc = pi.fillColor; } catch (e1) {}
      if (stk) { try { sc = pi.strokeColor; } catch (e2) {} }
      var rfc = null, rsc = null;
      try { rfc = pfInkLightBoth(fc); } catch (e3) { rfc = null; }
      try { if (stk) rsc = pfInkLightBoth(sc); } catch (e4) { rsc = null; }
      if (rfc) inkBucket(bp, rfc, nm, "填充");
      if (rsc) inkBucket(bp, rsc, nm, "描边");
      // v8.3: 叠印检查(图形侧,pageItem 级)——真机 28.0.0 上 PathItem 的这两个属性名尚未验证,
      //   读不到 / 抛异常由 pfOvp* 兜成 false(宁可不报,绝不误报);色值只在命中时才读,摊薄成本。
      // v8.6: 复用上面已读出的 fc / sc, 不再回读 pi.fillColor / pi.strokeColor
      try { if (pfOvpFill(pi))   pfOvpAdd("path", "填充", pfOvpDesc(fc), nm); } catch (e8) {}
      try {
        if (pfOvpStroke(pi)) {
          var scO = sc;   // 未描边时 sc 为 null, 此时才补读一次
          if (!scO) { try { scO = pi.strokeColor; } catch (eScO) {} }
          pfOvpAdd("path", "描边", pfOvpDesc(scO), nm);
        }
      } catch (e9) {}
      // v6.2: 描边过细——已描边且实测宽 <0.1mm(0.005mm 容差,防恰好 0.1mm 误报)
      // v7.8: 同一"实测宽(2 位小数)"只占 1 条,n 累加全量次数(前端仍按 mm 合并显示 ×n)
      try {
        if (stk) {
          var swMm = pi.strokeWidth * PT2MM;
          if (swMm >= 0 && swMm < THIN_STROKE_MM - 0.005) {
            bp.thin++;
            var swR = Math.round(swMm * 100) / 100;
            pfSampleAdd(bp.thinSamples, { mm: swR, name: nm }, String(swR), SAMPLE_CAP);
          }
        }
      } catch (e6) {}
      // v6.2: 色值极浅——填充/描边任一为 CMYK 且某分量四舍五入后 0<值<5
      // v8.5: 复用上面一次读出的 light,不再回读色值
      try {
        if (rfc && rfc.light) {
          black.light.count++;
          pfSampleAdd(black.light.samples,
            { src: "path", where: "填充", desc: rfc.light, name: nm }, rfc.light + "|填充|" + nm + "|path", SAMPLE_CAP);
        }
        if (rsc && rsc.light) {
          black.light.count++;
          pfSampleAdd(black.light.samples,
            { src: "path", where: "描边", desc: rsc.light, name: nm }, rsc.light + "|描边|" + nm + "|path", SAMPLE_CAP);
        }
      } catch (e7) {}
      tInk += new Date().getTime() - tI0;
    }

    // ---------- 图片嵌入 + 分辨率 数据结构 ----------
    // v5.7: 计数改为树遍历统计(只含可见图),与下面的清单、分辨率口径一致。
    // 旧版取文档级 pls.length / ris.length(含隐藏图),会出现"链接图片 3 张"
    // 但清单只列 1 张的数字对不上的情况。
    // v5.9: 文档级 placedItems 变量自 v5.7 起已无任何引用(死代码),删除,
    // 省掉每次检查一次跨桥调用;文档级集合只保留 rasterItems,
    // 仅用于 XMP 文件名解析(ris)的必要判断。
    var ris = doc.rasterItems;
    // v8.1: linkedAll/linkedHidden 移出本对象 —— 改由 pfLinkScope() 在点"嵌入"时按需统计,
    //   不再每轮检查都扫一遍文档级 placedItems(见文件末尾 pfLinkScope)
    // v8.15: nonNative/nonNativeCount/nonNativeHidden —— 非本机图稿(NonNativeItem),卡④单独统计。
    var imgs = { linked: [], linkedCount: 0, embeddedCount: 0, missingCount: 0,
                 nonNative: [], nonNativeCount: 0, nonNativeHidden: 0, truncated: false };

    // v4.8: Symbol 内部扫描统计(符号内可能含未转曲文字/低清图/油墨超标/RGB,
    // 旧版直接跳过导致漏检;下钻定义源后其内部对象进入统一树遍历)
    var symbols = { count: 0, scanned: 0 };

    // 有效 PPI = 72 / 矩阵基向量模长(与旋转/斜切角度无关)
    var RESO_MIN = 300;
    // v8.11: highSamples 供文件名列表 + hover 色块用; v8.21: samples/highSamples 改为全量收集(不再截前 5)
    var reso = { total: 0, lowCount: 0, okCount: 0, highCount: 0, samples: [], highSamples: [], truncated: false };

    function resoCheck(item, label) {
      var ppi = pfPpiOf(item); // v8.8: 提取为顶层 pfPpiOf(检查与降采样动作共用)
      if (ppi < 0) return;
      reso.total++;
      // v8.11: 记坐标用于 hover 色块;AI visibleBounds = [left,top,right,bottom](Y 向上)
      var rec = { name: label, ppi: ppi };
      try {
        var vb = item.visibleBounds;
        if (vb && vb.length === 4) rec.bounds = [vb[0], vb[1], vb[2], vb[3]];
      } catch (eB) {}
      if (ppi < RESO_MIN) {
        reso.lowCount++;
        // v8.21: 全部列出(取消 v6.5 的"仅列前 5");收集后统一按 ppi 升序排序(见 res.resolution 赋值前)
        reso.samples.push(rec);
      } else {
        reso.okCount++;
        // v8.8: 可见嵌入图有效 PPI > 610 ⇒ 计入"降到 600"清单(卡⑤徽标+按钮的数据源)。
        //   链接图(PlacedItem)按口径不计 —— 动作只处理嵌入图。
        if (ppi > PF_RESO_HIGH) {
          try {
            if (item.typename === "RasterItem") {
              reso.highCount++;
              // v8.21: 全部列出(取消"仅列前 5");收集后统一按 ppi 降序排序
              reso.highSamples.push(rec);
            }
          } catch (eHc) {}
        }
      }
    }

    // 通用: 取图片名称(name → file.name → 兜底)
    function imgName(item, fallback) {
      try { if (item.name && item.name !== "") return item.name; } catch (e) {}
      try { var f = item.file; if (f && f.name && f.name !== "") return f.name; } catch (e) {}
      return fallback;
    }

    // 从 XMP 元数据提取"嵌入"类型图片的文件名(嵌入位图 name/file 属性为空,只能从 XMP 取)
    // XMP manifest 中每个条目有 stMfs:linkForm(EmbedByReference=链接 / EmbedByValue=嵌入) 和 stRef:filePath
    function xmpEmbeddedNames() {
      var names = [];
      try {
        var xs = doc.XMPString;
        if (!xs) return names;
        var forms = [], paths = [], m;
        var reF = /<stMfs:linkForm>([^<]*)<\/stMfs:linkForm>/g;
        var reP = /<stRef:filePath>([^<]*)<\/stRef:filePath>/g;
        while ((m = reF.exec(xs)) !== null) forms.push(m[1]);
        while ((m = reP.exec(xs)) !== null) paths.push(m[1]);
        for (var i = 0; i < forms.length && i < paths.length; i++) {
          if (forms[i] === "EmbedByValue") {
            var p = paths[i];
            var nm = p;
            var ix = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
            if (ix >= 0) nm = p.substring(ix + 1);
            names.push(nm);
          }
        }
      } catch (ex) {}
      return names;
    }

    // 无位图时跳过 XMP 解析(XMP 文本可能很大,解析开销高)
    var xmpEmbNames = (CK.rs && ris.length > 0) ? xmpEmbeddedNames() : []; // v8.7: 只有卡⑤开才解析(XMP 文本可能很大)
    var xmpSeq = 0;      // 顺序兜底指针
    var rasterIdx = 0;   // 已处理的嵌入位图计数
    var placedIdx = 0;   // 已处理的链接图计数
    function embName(item, idx, fallback) {
      var n = imgName(item, "");
      if (n !== "") return n;
      // XMP 嵌入条目数与文档嵌入位图数一致时,按索引精确对应;否则按顺序兜底
      if (xmpEmbNames.length === ris.length && idx < xmpEmbNames.length) return xmpEmbNames[idx];
      if (xmpSeq < xmpEmbNames.length) return xmpEmbNames[xmpSeq++];
      return fallback;
    }

    // ---------- 每类对象独立扫描配额(v3.6/v3.7) ----------
    // 防大文件卡死;每类各自最多 MAX_SCAN 个,统计不再因扫描顺序偏科。
    // 注: 超配额由各调用方挂对应类别自己的 truncated(不再统一挂 hidden,
    //      v4.8 修复: 原先任何类超限都会误置 hidden.truncated,导致隐藏对象
    //      卡错误显示"仅扫描前 3000 个")。
    var scanTicks = {};
    // v8.7.1: 诊断 —— 每类对象的**实际访问数**(不受开关/配额影响),与 scanTicks
    //   (真正进入检查分支的数)一起随 res.diag 下发,供页脚核实"关掉的卡是否真的没扫"
    var vN = {};
    // v8.7.2: 诊断 —— 出血/油墨累计耗时 + 出血组级剪枝统计(页脚分解行)
    var tBleed = 0, tInk = 0, prunedG = 0;
    // v8.7.3: 细分计时 —— 把"遍历·其他"拆成 typename 读 / hidden 读 / 列表访问
    //   (pageItems+每轮 length) / 对象索引取用 4 项,定位单对象 ~0.86ms 的构成。
    //   每 8 个对象采样 1 次 ×8 外推(tCnt 或循环下标),Date 调用降到 1/8,开销可忽略。
    var tType = 0, tHid = 0, tColl = 0, tIdx = 0, tCnt = 0;
    var evL = 0, evG = 0; // v8.7.6: every 路径标注 1=生效 0=未生效/未走到 -1=尝试后异常
    function underQuota(cat) {
      var n = scanTicks[cat] || 0;
      if (n >= MAX_SCAN) return false;
      scanTicks[cat] = n + 1;
      return true;
    }

    // ---------- 树遍历 ----------
    // 单个对象: 按 typename 分派(可见性已由 walkLayer 的图层过滤保证,
    // 无需再传 vis 标志 —— v4.8 清理死参数)
    function visitItem(it, depth, skipBleed) {
      if (depth > 64) return; // 防异常深嵌套导致栈溢出(超过深度放弃下钻)
      tCnt++;
      var tSmp = ((tCnt & 7) === 0); // v8.7.3: 每 8 个对象采样计时 1 次
      var tn = "";
      var tT0 = tSmp ? new Date().getTime() : 0;
      try { tn = it.typename; } catch (eT) {
        if (tSmp) tType += (new Date().getTime() - tT0) * 8;
        return;
      }
      if (tSmp) tType += (new Date().getTime() - tT0) * 8;

      // 组: 隐藏组整棵子树跳过;可见组继续下钻
      if (tn === "GroupItem") {
        var gHidden = false;
        var tH0 = tSmp ? new Date().getTime() : 0;
        try { gHidden = (it.hidden === true); } catch (eGv) {}
        if (tSmp) tHid += (new Date().getTime() - tH0) * 8; // v8.7.3: 诊断
        if (gHidden) {
          sawHidden = true;   // v8.1: 见到隐藏组 ⇒ 内部可能有隐藏文字
          if (underQuota("group")) hidden.itemCount++;
          else hidden.truncated = true; // v4.8: 隐藏组超配额只挂 hidden 自己的截断
          return;
        }
        vN.group = (vN.group || 0) + 1; // v8.7.1: 诊断计数
        // v8.6: 组级出血测量改为"只在子项读不出来时兜底" —— 原来无条件先测一次, 而组的
        //   geometricBounds 是纯几何量(**含隐藏子项**): 可见组里若有隐藏子项越界, 组级测量
        //   会把它的超出算进出血(measureItem 每边取 max) ⇒ 可能**漏报出血不足**, 与"隐藏
        //   内容不参与印刷统计"的口径相悖。可见子项本就各自测过(取 max, 天然幂等) ⇒ 正常
        //   路径上组级测量既冗余又有害; 只有读不到子项时它才是唯一测量, 那时才该兜。
        var childSkip = skipBleed;
        try {
          var tC0 = tSmp ? new Date().getTime() : 0;
          var kids = it.pageItems;
          var kLim = kids.length; // v8.7.4: 长度只读一次 —— 原先剪枝条件+循环条件各重读一轮
          if (tSmp) tColl += (new Date().getTime() - tC0) * 8; // v8.7.3: 诊断
          // v8.7.2: 出血组级剪枝 —— 组 geometricBounds 是子项 bounds 的并集(含隐藏子项,
          //   故恒 ≥ 可见子项)。若组 bounds 完整落入某个画板、且与其他画板均不相交, 则每个
          //   可见子项也必然完整落在该画板内 ⇒ 四向超出量恒 ≤0、不会刷新任何极值; 唯一会
          //   写入的状态是该画板的 hasContent —— 这里直接补写, 结果与逐子项测量完全一致。
          //   收益: 组内成千上万个路径不再逐个读 geometricBounds —— AI 要逐段算贝塞尔包围盒,
          //   是本面板最大的单项耗时(v8.7.2 实测: 9967 路径 ≈ 9 秒)。
          //   裁剪组的越界部分本来就不输出, 跳过它不影响印前结论。
          if (!childSkip && CK.ab && kLim > 0) {
            var ggb = null;
            try { ggb = it.geometricBounds; } catch (eGg) {}
            if (ggb && ggb.length === 4) {
              var inA = -1, canPrune = true;
              for (var gbi = 0; gbi < abRects.length; gbi++) {
                var gr = abRects[gbi];
                if (ggb[0] >= gr[0] && ggb[2] <= gr[2] && ggb[1] <= gr[1] && ggb[3] >= gr[3]) {
                  if (inA === -1) inA = gbi; // 完整落入该画板
                } else if (!(ggb[2] < gr[0] || ggb[0] > gr[2] || ggb[1] < gr[3] || ggb[3] > gr[1])) {
                  canPrune = false; // 与某画板部分相交(可能跨界)⇒ 子项必须逐个测
                  break;
                }
              }
              if (canPrune && inA !== -1) {
                childSkip = true;
                prunedG++;
                for (var gh = 0; gh < abRects.length; gh++) {
                  var ghr = abRects[gh];
                  if (ggb[0] >= ghr[0] && ggb[2] <= ghr[2] && ggb[1] <= ghr[1] && ggb[3] >= ghr[3])
                    abBleed[gh].hasContent = true; // 复刻"子项落在画板内"必写的 hasContent
                }
              }
            }
          }
            // v8.7.4: 长度已提到循环外,循环里不再碰 kids.length
          // v8.7.6(实验②): every 优先(宿主内部递交对象,免每次索引);
          //   false ⇒ 回退索引循环(消费为 0 无重复);异常 ⇒ 抛给 eGk(同旧版)
          evG = -1;
          var usedEvG = pfEvery(kids, kLim, function (kid) {
            visitItem(kid, depth + 1, childSkip);
          });
          evG = usedEvG ? 1 : 0;
          if (!usedEvG) {
            // 索引回退(与 v8.7.4 完全一致): 索引取用每 8 轮采样计时(v8.7.3 诊断)
            for (var k = 0; k < kLim; k++) {
              var kSmp = ((k & 7) === 0);
              var tI0 = kSmp ? new Date().getTime() : 0;
              var kid = kids[k];
              if (kSmp) tIdx += (new Date().getTime() - tI0) * 8;
              visitItem(kid, depth + 1, childSkip);
            }
          }
        } catch (eGk) {
          sawHidden = true;   // v8.1: 组内读不到 ⇒ 不敢断言"无隐藏"
          if (!childSkip) bleedOf(it, false); // v5.25 兜底: 子项没下钻成, 退回组级 bounds, 别漏测
        }
        return;
      }

      // 对象自身隐藏(Ctrl+3)
      var selfHidden = false;
      var tH1 = tSmp ? new Date().getTime() : 0;
      try { selfHidden = (it.hidden === true); } catch (eH) {}
      if (tSmp) tHid += (new Date().getTime() - tH1) * 8; // v8.7.3: 诊断

      var cat = "";
      if (tn === "TextFrame") cat = "text";
      else if (tn === "PathItem") cat = "path";
      else if (tn === "CompoundPathItem") cat = "compound";
      else if (tn === "MeshItem") cat = "mesh";
      else if (tn === "SymbolItem") cat = "symbol";
      else if (tn === "RasterItem") cat = "raster";
      else if (tn === "PlacedItem") cat = "placed";
      if (cat === "") return;
      vN[cat] = (vN[cat] || 0) + 1; // v8.7.1: 诊断计数(可见+隐藏都算)

      // 隐藏对象统计(每类独立配额);隐藏内容不输出 → 跳过一切印刷相关检查
      if (selfHidden) {
        sawHidden = true;   // v8.1: 见到隐藏对象(可能是隐藏文本框) ⇒ 需保留隐藏文字扫描
        vN.hid = (vN.hid || 0) + 1; // v8.7.1: 诊断计数(整类跳过)
        if (underQuota(cat)) hidden.itemCount++;
        else hidden.truncated = true; // v5.6/B1: 超配额也必须挂截断标记,否则隐藏数被低估且界面无提示
        return;
      }

      if (tn === "TextFrame") {
        if (!skipBleed) bleedOf(it, false); // v5.25: 出血先于配额(配额只截断统计,不截断出血测量)
        // v8.7: 卡③(字体)与卡⑥(文字油墨/叠印)都要处理文本帧;两卡都关 ⇒ 只留出血测量
        if (!CK.ft && !CK.ik) return;
        // v4.8: 配额检查前置,totalText 只统计实际扫描数(原在配额前++,超限仍虚增)
        if (!underQuota("text")) { if (CK.ft) fonts.truncated = true; return; }
        if (CK.ft) fonts.totalText++;
        // v8.5: characterAttributes 只解析一次 —— 原实现每步都重新解析
        //   textRange.characterAttributes(字体名 / 字号 / 填充色给油墨 / 填充色给极浅 / 叠印 共 5 遍),
        //   同一帧要付 5 次链解析的跨桥成本;现在一次取回 ca 全程复用。
        var ca = null;
        try { ca = it.textRange.characterAttributes; } catch (eCa) { ca = null; }
        var fn = "";
        if (CK.ft) {
          try { fn = ca.textFont.name; }
          catch (e3) { fn = "(混合字体)"; }
          if (fn && !seen[fn]) { seen[fn] = true; fonts.names.push(fn); }
        }
        // v8.6: 片段只取一次 —— pfSnippet 是一次跨桥读(contents)+正则, 原来本帧最多被调
        //   4 次(极小字号/油墨入桶/极浅样本/叠印样本); 而"油墨入桶"那条是无条件执行的,
        //   所以提前取一次不增加干净帧的成本, 出问题的帧则省下 1~3 次读。
        // v8.7: 只有卡③开才读 contents —— 卡3关卡6开时样本名留空,省掉这次长串跨桥读。
        var snip = CK.ft ? pfSnippet(it) : "";
        if (CK.ft) {
          // v5.15: 极小字号检测(混合字号帧读 size 会抛异常,跳过不误报)
          try {
            var fsz = ca.size;
            if (typeof fsz === "number" && isFinite(fsz) && fsz > 0 && fsz < TINY_PT) {
              tiny.count++;
              if (fsz < TINY_BAD_PT) tiny.badCount++; // v6.8: <5pt 额外计入重度(嵌套)
              if (tiny.samples.length < 5) tiny.samples.push({ t: snip, pt: pfRound(fsz) });
            }
          } catch (eSz) {}
        }
        // v8.7: 以下"油墨总量 / 色版极浅 / 叠印"全部属卡⑥,关掉时一个色值都不读
        if (CK.ik) {
          // v8.5: 填充色一次读出"油墨总量 + 极浅"(等价于原 pfTextInk + pfLightChannel 两次读数);
          //   ca 解析失败或混合色仍按旧口径记 mixed。
          var rtx = null, fcTx = null;
          if (!ca) { rtx = { total: -1, type: "mixed", desc: "混合颜色" }; }
          else {
            try { fcTx = ca.fillColor; } catch (eFc) { fcTx = null; }
            try { rtx = pfInkLightBoth(fcTx); } catch (eTi) { rtx = { total: -1, type: "mixed", desc: "混合颜色" }; }
          }
          if (rtx) inkBucket(black.text, rtx, snip, "填充");
          // v6.2: 色值极浅(文字填充色)
          // v7.8: 按不同色值收(与图形侧同一个池),n 累加全量次数
          if (rtx && rtx.light) {
            black.light.count++;
            var ltfName = snip;
            pfSampleAdd(black.light.samples,
              { src: "text", where: "填充", desc: rtx.light, name: ltfName },
              rtx.light + "|填充|" + ltfName + "|text", SAMPLE_CAP);
          }
          // v8.3: 叠印检查(文字侧)——**只能走字符级**,真机 28.0.0 上 TextFrame 没有
          //   pageItem 级 fillOverprint/strokeOverprint(探针 v1 实测为"缺失")。
          //   两个布尔读很便宜(characterAttributes 本来就已读过),命中才取色值 + 片段。
          //   v8.5: 复用同一个 ca,不再重新解析。
          try {
            var ovf = pfCharOvpFill(ca), ovs = pfCharOvpStroke(ca);
            if (ovf || ovs) {
              if (ovf) pfOvpAdd("text", "填充", pfOvpDesc(fcTx), snip);
              if (ovs) {
                // v8.6: 描边色只在真的命中叠印描边时才读(多数帧不描边, 这一读可省)
                var scTx = null; try { scTx = ca.strokeColor; } catch (eSc) {}
                pfOvpAdd("text", "描边", pfOvpDesc(scTx), snip);
              }
            }
          } catch (eOvp) {}
        }
        return;
      }
      if (tn === "PathItem") {
        if (!skipBleed) bleedOf(it, true);  // v5.25: 出血先于配额(配额只截断统计,不截断出血测量)
        if (!CK.ik) return; // v8.7: 卡⑥关 ⇒ 路径一个颜色/叠印/描边属性都不读(最大的逐对象开销)
        if (!underQuota("path")) { black.path.truncated = true; return; }
        scanPathInk(it);
        return;
      }
      if (tn === "CompoundPathItem") {
        if (!skipBleed) bleedOf(it, true);  // v5.25: 出血先于配额(配额只截断统计,不截断出血测量)
        if (!CK.ik) return; // v8.7: 同上,复合路径只取首组件色给卡⑥
        if (!underQuota("compound")) { black.path.truncated = true; return; }
        try { scanPathInk(it.pathItems[0]); } catch (eC) {}
        return;
      }
      if (tn === "MeshItem") {
        if (!skipBleed) bleedOf(it, false); // v5.25: 出血先于配额(配额只截断统计,不截断出血测量)
        if (!underQuota("mesh")) return;
        return;
      }
      if (tn === "SymbolItem") {
        if (!skipBleed) bleedOf(it, false); // v5.25: 出血先于配额(配额只截断统计,不截断出血测量)
        if (!underQuota("symbol")) return;
        // v4.8: 下钻 Symbol 定义源,扫描内部对象(缺失字体/分辨率/油墨等)
        // 多个实例引用同一符号时会重复扫描(与"实际输出内容"口径一致);
        // 定义源不可访问时静默跳过,仅统计数量
        symbols.count++;
        // v8.7: 符号内部对象只喂卡③④⑤⑥ —— 这些卡都关时只计数、不下钻
        if (!CK.ft && !CK.im && !CK.rs && !CK.ik) return;
        try {
          var symDef = null;
          try { symDef = it.symbol; } catch (eSD) {}
          var symSrc = null;
          if (symDef) {
            try { symSrc = symDef.item; } catch (eSI) {}
            if (!symSrc) { try { symSrc = symDef; } catch (eS2) {} }
          }
          if (symSrc && symSrc.pageItems) {
            var symKids = symSrc.pageItems;
            var syLim = symKids.length; // v8.7.4: 长度提到循环外
            for (var sk = 0; sk < syLim; sk++) visitItem(symKids[sk], depth + 1, skipBleed);
            symbols.scanned++;
          }
        } catch (eSym) {}
        return;
      }
      if (tn === "RasterItem") {
        if (!skipBleed) bleedOf(it, false); // v5.25: 出血先于配额(配额只截断统计,不截断出血测量)
        if (!CK.im && !CK.rs) return; // v8.7: 卡④⑤都关 ⇒ 嵌入位图一个属性都不读
        if (!underQuota("raster")) { reso.truncated = true; imgs.truncated = true; return; }
        if (CK.im) imgs.embeddedCount++; // v5.7: 只统计可见的嵌入位图
        if (CK.rs) resoCheck(it, embName(it, rasterIdx, "(嵌入位图" + (rasterIdx + 1) + ")"));
        rasterIdx++;
        return;
      }
      // PlacedItem
      if (!skipBleed) bleedOf(it, false); // v5.25: 出血先于配额(配额只截断统计,不截断出血测量)
      if (!CK.im && !CK.rs) return; // v8.7: 卡④⑤都关 ⇒ 链接图一个属性都不读
      if (!underQuota("placed")) { reso.truncated = true; imgs.truncated = true; return; }
      // v8.7: 计数/存在性/清单属卡④,关掉时跳过(file.exists 是一次跨桥读)
      if (CK.im) {
        imgs.linkedCount++; // v5.7: 只统计可见的链接图(隐藏链接图不参与印刷,不计入)
        // v5.15: 源文件存在性——被移动/改名/未随包拷贝的链接 AI 输出时会用
        // 低清预览替代;仅 file.exists 明确为 false 才计缺失,读不到不算
        var lkMissing = false;
        try { lkMissing = (it.file.exists === false); } catch (eEx2) {}
        if (lkMissing) imgs.missingCount++;
      }
      // 文件路径只读一次: 前 5 个用于展示(v6.5: 50→5,列表统一"仅列前 5"),同时取扩展名判断位图/矢量
      // v8.7: 卡⑤要扩展名、卡④要路径 —— 进到本分支说明至少开了一个,路径照读
      var fp = "";
      try { fp = String(it.file.fsName); } catch (e11) {}
      if (CK.im && imgs.linked.length < 5) {
        imgs.linked.push({ name: it.name || "(链接图)", file: fp || "(无法读取路径)", missing: lkMissing });
      }
      // 矢量链接(PDF/AI/EPS/SVG)没有有效分辨率: identity 矩阵会被算成
      // 72ppi 而误报"低于300ppi",只对位图扩展名检查(v3.6);
      // 扩展名拿不到时保守起见仍检查(与旧版一致)
      if (CK.rs) {
        var extB = "";
        var dotB = fp.lastIndexOf(".");
        if (dotB >= 0) extB = fp.substring(dotB + 1).toLowerCase();
        var isBmp = (extB === "tif" || extB === "tiff" || extB === "jpg" || extB === "jpeg" ||
                     extB === "png" || extB === "psd" || extB === "bmp" || extB === "gif");
        if (isBmp || extB === "") {
          resoCheck(it, imgName(it, "(链接图" + (placedIdx + 1) + ")"));
        }
      }
      placedIdx++;
    }

    // 图层: 隐藏图层整层子树跳过(0 次对象读取);可见层先下钻子图层再遍历对象
    function walkLayer(ly, depth) {
      if (depth > 64) return;
      try { if (ly.visible === false) { sawHidden = true; return; } } catch (eLv) { sawHidden = true; return; }
      try {
        var subs = ly.layers;
        var sLim = subs.length; // v8.7.4: 长度提到循环外(与 items/kids 同口径)
        for (var si = 0; si < sLim; si++) walkLayer(subs[si], depth + 1);
      } catch (eLs) { sawHidden = true; }   // v8.1: 子图层读不到 ⇒ 不敢断言"无隐藏"
      try {
        var tC1 = new Date().getTime(); // v8.7.3: 诊断 —— 图层对象列表取用(每层仅一次,直接计)
        var items = ly.pageItems;
        var iLim = items.length;         // v8.7.4: 长度只读一次(原在循环条件里每轮重读,占遍历 65%)
        tColl += new Date().getTime() - tC1;
        // v8.7.6(实验②): every 优先(宿主内部递交对象,免每次 0.25ms 索引);
        //   false ⇒ 回退索引循环(消费为 0 无重复);异常 ⇒ 抛给 eLi(同旧版)
        evL = -1;
        var usedEvL = pfEvery(items, iLim, function (itm) { visitItem(itm, 0, false); });
        evL = usedEvL ? 1 : 0;
        if (!usedEvL) {
          // 索引回退(与 v8.7.4 完全一致): 索引取用每 8 轮采样计时(v8.7.3 诊断)
          for (var ii = 0; ii < iLim; ii++) {
            var iSmp = ((ii & 7) === 0);
            var tI1 = iSmp ? new Date().getTime() : 0;
            var itm = items[ii];
            if (iSmp) tIdx += (new Date().getTime() - tI1) * 8;
            visitItem(itm, 0, false);
          }
        }
      } catch (eLi) { sawHidden = true; }   // v8.1: 对象列表读不到 ⇒ 同上
    }
    try {
      var topLayers = doc.layers;
      var tLim = topLayers.length; // v8.7.4: 长度提到循环外
      for (var liW = 0; liW < tLim; liW++) walkLayer(topLayers[liW], 0);
    } catch (eW) { sawHidden = true; }      // v8.1: 顶层图层读不到 ⇒ 同上
    var tWalk = new Date().getTime(); // v8.7.1: 诊断 —— 树遍历(含出血/油墨/字体/分辨率)耗时

    // ---------- v5.21: 隐藏文字统计 ----------
    // 树遍历跳过隐藏子树(提速优化),隐藏文字因此不进 totalText/缺失检测;
    // 这里用 doc.textFrames 文档级全集(含隐藏层/隐藏对象/锁定,符号内文字不在
    // 其中)单独补一遍: 隐藏帧计数,字体名并入涉及字体与缺失检测。
    // 封顶 500 帧(诊断性质,大文档不再往下数,挂 truncated);
    // 可见性判定复用一键转曲的 pfBlockInfo(沿 parent 链找 hidden 节点)。
    var hiddenText = { count: 0, missingCount: 0, truncated: false };
    // v8.1: 前置门控 —— 主遍历只要遇到过一个隐藏节点(隐藏图层/隐藏组/隐藏对象),
    //   才可能存在"隐藏文字";一个都没遇到时隐藏文字必然为 0,于是这次"文档级 textFrames
    //   全量扫描(封顶 500 帧,每帧还都要沿 parent 链判可见性)"可以整段跳过。
    //   ⚠ 只要有任何读取异常都置 sawHidden=true,宁可多扫不多漏(见 walkLayer/visitItem)。
    // v8.7: 隐藏文字统计属卡③ —— 字体卡关掉时整段跳过(这次补扫最多要遍历 500 帧)。
    if (sawHidden && CK.ft) {
      try {
        var dtfsAll = doc.textFrames;
        var capHT = dtfsAll.length > 500 ? 500 : dtfsAll.length;
        for (var ht = 0; ht < capHT; ht++) {
          var tfH = dtfsAll[ht];
          var visH = true;
          try {
            var blkH = pfBlockInfo(tfH);
            if (blkH && blkH.reason === "hidden") visH = false;
          } catch (eBkH) {}
          if (visH) continue;
          hiddenText.count++;
          var fnH = "";
          try { fnH = tfH.textRange.characterAttributes.textFont.name; } catch (eFnH) { fnH = ""; }
          if (fnH && fnH !== "(混合字体)") {
            if (!seen[fnH]) { seen[fnH] = true; fonts.names.push(fnH); }
            if (pfIsFontMissing(fnH)) hiddenText.missingCount++;
          }
        }
        if (dtfsAll.length > capHT) hiddenText.truncated = true;
      } catch (eHT) {}
    }
    var tHT = new Date().getTime(); // v8.7.1: 诊断 —— 隐藏文字补扫耗时

    // ---------- 扫描后处理: 缺失字体 / 结果挂载 ----------
    // 检测缺失字体: 与系统字体表对比(表已缓存于全局 __pfSysFonts,跨检查复用)
    // v8.7: 属卡③ —— 字体卡关掉时跳过(逐字体查表也要跨桥读)
    if (CK.ft) try {
      var missMap = {};
      // v8.5: 门控改为"探测已启用 或 全表快照可用" —— 按需探测模式不建全表,
      //   旧门控(__pfSysFontsReady)会恒为 false ⇒ 缺失检测会整体失效。
      if (__pfProbeOn || (typeof __pfSysFontsReady !== "undefined" && __pfSysFontsReady)) {
        for (var mfi = 0; mfi < fonts.names.length; mfi++) {
          var n = fonts.names[mfi];
          if (n && n !== "(混合字体)" && pfIsFontMissing(n)) missMap[n] = true;
        }
      }
      for (var mk in missMap) fonts.missingFonts.push(mk);
      fonts.missingFonts.sort(); // v5.6/B4: 固定字母序,同一文档每次检查列表顺序一致
    } catch (eMiss) {}
    var tMiss = new Date().getTime(); // v8.7.1: 诊断 —— 缺失字体查表耗时
    // v5.16: v5.10~v5.12 的诊断量(res.fontDiag/文档级扫描/命中明细)已随根因
    // 确诊(占位条目)整体移除,检查耗时回到 v5.9 水平;占位条目过滤(pfIsFontMissing)保留。
    fonts.outlined = (fonts.totalText === 0);
    res.fonts = fonts;
    res.black = black;
    // v8.1: 链接图范围统计已移出主流程 —— 旧版这里每轮都跑一次 pfCountAllLinks(doc)
    //       (全文档 placedItems 遍历 + 逐项沿 parent 链判隐藏),但它只服务"一键嵌入"的
    //       确认框,用户极少点。现改为点"嵌入"时按需调用 pfLinkScope()(见文件末尾)。
    // v8.15: 非本机图稿 —— 卡④开才读文档级 nonNativeItems(树遍历白名单不含此类,见 pfNonNativeOf)
    if (CK.im) {
      var nn = pfNonNativeOf(doc);
      imgs.nonNativeCount = nn.count;
      imgs.nonNativeHidden = nn.hidden;
      imgs.nonNative = nn.names;
    }
    res.images = imgs;
    // v8.21: 卡⑤两张清单全量输出 —— 遍历结束统一排序(低→高 / 高→低);比较函数失败不影响"全列出"
    try { reso.samples.sort(function (a, b) { return a.ppi - b.ppi; }); } catch (eSrt1) {}
    try { reso.highSamples.sort(function (a, b) { return b.ppi - a.ppi; }); } catch (eSrt2) {}
    res.resolution = reso;
    res.symbols = symbols;
    res.tiny = tiny; // v5.15: 极小字号统计
    res.hiddenText = hiddenText; // v5.21: 隐藏文字统计

    // 实际出血汇总: 每个画板独立判定;v4.2 起空画板也判定(按 0 出血计入"不足")
    // v4.5 起四边全判: 每条边的实测出血独立检查,任一边 <3mm 即列入不足清单。
    // 内容未贴到的边出血按 0 计(内容没超出画板边缘就没有出血)——例如画板只有
    // 左上角贴到、右下角留白,右下 0mm 也会报,不再因为"贴到的边达标"而整体放行。
    // v8.7: 卡①关 ⇒ 跳过出血汇总(bleed.supported 保持 false,前端对关闭的卡只渲染占位)
    if (CK.ab) {
      bleed.supported = true;
      for (var bs = 0; bs < abBleed.length; bs++) {
        var stB = abBleed[bs];
        var shortEdges = [];
        // 收集不足边: 实测出血 < 3mm(含 v4.1 的 0.05mm 容差,防 8.5pt=2.9986mm 误报)
        var pushShort = function (edge, pt) {
          if (pt * PT2MM < BLEED_MIN_MM - 0.05) shortEdges.push({ edge: edge, mm: pfRound(pt * PT2MM) });
        };
        if (stB.hasContent) {
          pushShort("上", stB.top);
          pushShort("下", stB.bottom);
          pushShort("左", stB.left);
          pushShort("右", stB.right);
        } else {
          // v4.2: 空画板四方向出血为 0,全部不足
          shortEdges = [{ edge: "上", mm: 0 }, { edge: "下", mm: 0 }, { edge: "左", mm: 0 }, { edge: "右", mm: 0 }];
        }
        var isInsufficient = shortEdges.length > 0;
        // 最差边(兜底展示用): 不足边中数值最小的一条
        var worstEdge = "";
        var worstMm = Infinity;
        for (var we = 0; we < shortEdges.length; we++) {
          if (shortEdges[we].mm < worstMm) { worstMm = shortEdges[we].mm; worstEdge = shortEdges[we].edge; }
        }
        var minPt = Math.min(stB.top, stB.bottom, stB.left, stB.right); // 四边最小(pt)
        bleed.artboards.push({
          name: boards[bs].name,
          top: pfRound(stB.top * PT2MM), bottom: pfRound(stB.bottom * PT2MM),
          left: pfRound(stB.left * PT2MM), right: pfRound(stB.right * PT2MM),
          minMm: pfRound(minPt * PT2MM),
          hasContent: stB.hasContent,
          worstEdge: worstEdge,
          shortEdges: shortEdges,   // v4.5: 该画板所有 <3mm 的边 [{edge, mm}]
          insufficient: isInsufficient
        });
      }
    }
    res.bleed = bleed;
    // v8.7.1: 诊断结果 —— 页脚显示。ticks=path/text 等真正进入检查分支的次数
    //   (关掉的卡对应 ticks 不增长),vis=树遍历访问到的各类对象总数。
    var preMs = tSetup - t0;
    res.diag = {
      ms: { pre: preMs, walk: tWalk - tSetup, ht: tHT - tWalk,
            miss: tMiss - tHT, total: new Date().getTime() - t0 },
      preSplit: { font: mFont, clearHover: mClear, rest: preMs - mFont - mClear },
      ticks: scanTicks, vis: vN,
      split: { bleed: tBleed, ink: tInk, pruned: prunedG },
      fine: { type: tType, hid: tHid, coll: tColl, idx: tIdx },
      ev: { l: evL, g: evG } // v8.7.6: every 路径 1=生效 0=回退/未走到 -1=尝试后异常
    };

    // v8.24: 落盘细分诊断,外部可直接读 %TEMP%/pf_run_diag.txt
    pfRunDiag("doc=" + res.docName +
      " cards=" + (CK.ab ? "1" : "0") + (CK.hd ? "1" : "0") + (CK.ft ? "1" : "0") +
                   (CK.im ? "1" : "0") + (CK.rs ? "1" : "0") + (CK.ik ? "1" : "0") +
      " total=" + res.diag.ms.total + " pre=" + preMs +
      " font=" + mFont + " clearHover=" + mClear + " setupRest=" + (preMs - mFont - mClear) +
      " walk=" + res.diag.ms.walk + " ht=" + res.diag.ms.ht + " miss=" + res.diag.ms.miss);

    return pfReturn(res);
  } catch (err) {
    res.ok = false;
    res.error = "检查过程出错: " + String(err);
    return pfReturn(res);
  }
}

// ============================================================
// 一键操作: 按需解锁/显示图层(含子图层)
// unlockAll=true 时解锁; showAll=true 时显示; 可单独或同时
// ============================================================
function pfUnlockLayer(layer, unlockAll, showAll) {
  if (unlockAll) { try { layer.locked = false; } catch (e) {} }
  if (showAll) { try { layer.visible = true; } catch (e) {} }
  try {
    var sub = layer.layers;
    for (var i = 0; i < sub.length; i++) pfUnlockLayer(sub[i], unlockAll, showAll);
  } catch (e) {}
}

// ============================================================
// 阻挡检测: 沿 parent 链向上(对象 → 组 → 图层 → 父图层)逐级检查
// 修 bug: 旧逻辑只看文字所在图层,漏掉两类真实阻挡——
//   1) 对象自身被 Ctrl+2 锁定(pageItem.locked,与图层锁定无关)
//   2) 文字在被锁定的组(groupItem)里,或对象被 Ctrl+3 隐藏
// 返回 {reason:"hidden"|"locked", node:阻挡节点},便于按勾选状态精确解除
// ============================================================
function pfBlockInfo(item) {
  var p = item, guard = 0;
  while (p && guard++ < 40) {
    var tn = "";
    try { tn = p.typename; } catch (et) { break; }
    if (tn === "Document") break;
    try { if (p.visible === false || p.hidden === true) return { reason: "hidden", node: p }; } catch (e) {}
    try { if (p.locked === true) return { reason: "locked", node: p }; } catch (e) {}
    try { p = p.parent; } catch (ep) { break; }
  }
  return null;
}

// 解除单个阻挡节点(Layer 用 visible,对象用 hidden);成功返回 true
function pfClearBlock(node, reason) {
  try {
    if (reason === "locked") { node.locked = false; return true; }
    if (reason === "hidden") {
      var tn = "";
      try { tn = node.typename; } catch (et) {}
      if (tn === "Layer") node.visible = true;
      else node.hidden = false;
      return true;
    }
  } catch (e) {}
  return false;
}

// ============================================================
// 转曲内核(不回传 CEP): 只转曲"可见且未锁定"的文字
// showAll/unlockAll 控制转曲前是否先解除隐藏/锁定;
// v3.9: "解锁"同时覆盖图层锁定与对象级锁定(Ctrl+2)、锁定组;
//       "显示"同时覆盖图层隐藏与对象级隐藏(Ctrl+3)。
//       未勾选项对应的阻挡状态原样保留,该文字跳过不转。
// v8.26: 从 pfOutlineAll 抽出,供「一键导出印刷 PDF」在副本上复用。
// ============================================================
function pfOutlineCore(doc, showAll, unlockAll) {
  var res = { outlined: 0, skipped: 0, failed: 0, unlocked: 0, unhidden: 0 };
  var sAll = (showAll === true);
  var uAll = (unlockAll === true);

  // 1. 按需解锁/显示全部图层(含子图层)
  if (sAll || uAll) {
    var layers = doc.layers;
    for (var i = 0; i < layers.length; i++) pfUnlockLayer(layers[i], uAll, sAll);
  }

  // 2. 转曲文字(倒序,避免集合变化导致漏转)
  var tfs = doc.textFrames;
  for (var j = tfs.length - 1; j >= 0; j--) {
    var tf = tfs[j];
    var info = null;
    try { info = pfBlockInfo(tf); } catch (e1) {}
    // 按勾选状态逐层解除阻挡: 对象→组→图层可能叠多层锁定/隐藏,
    // 旧版只解一层,遇到"锁定对象在锁定组内"会漏转(v3.3 修复),改为循环解除
    var guardB = 0;
    while (info && guardB++ < 10) {
      var clearable = (info.reason === "locked" && uAll) || (info.reason === "hidden" && sAll);
      if (!clearable || !pfClearBlock(info.node, info.reason)) break;
      if (info.reason === "locked") res.unlocked++; else res.unhidden++;
      try { info = pfBlockInfo(tf); } catch (e2) {}
    }
    if (info) { res.skipped++; continue; }
    try { tf.createOutline(); res.outlined++; } catch (e) { res.failed++; }
  }
  return res;
}

// 一键转曲(原入口,行为不变)
function pfOutlineAll(showAll, unlockAll) {
  var res = { ok: false };
  try {
    if (app.documents.length === 0) { res.error = "当前没有打开的文档。"; return pfReturn(res); }
    var r = pfOutlineCore(app.activeDocument, showAll, unlockAll);
    res.ok = true;
    res.outlined = r.outlined;
    res.skipped = r.skipped;
    res.failed = r.failed;
    res.unlocked = r.unlocked;
    res.unhidden = r.unhidden;
    res.message = "已转曲 " + r.outlined + " 个文本框" +
      (r.unlocked > 0 ? "，解除锁定 " + r.unlocked + " 处" : "") +
      (r.unhidden > 0 ? "，取消隐藏 " + r.unhidden + " 处" : "") +
      (r.skipped > 0 ? "，跳过 " + r.skipped + " 个(隐藏/锁定，未勾选对应选项)" : "") +
      (r.failed > 0 ? "，失败 " + r.failed + " 个" : "") + "。";
  } catch (err) {
    res.ok = false;
    res.error = "转曲失败: " + String(err);
  }
  return pfReturn(res);
}

// v8.0: 统计"文档全部链接图 + 其中隐藏的" —— 供确认框如实说明嵌入范围。
//   背景: 检查端是树遍历"只含可见图"(v5.7),而 pfEmbedAll 走 doc.placedItems(**含隐藏**),
//   两处范围不同 ⇒ 卡片上的"链接图片 N 张" != 实际会被嵌入的张数。
//   隐藏判定: 对象自身 hidden,或任一祖先组 hidden,或所属图层 visible === false。
function pfCountAllLinks(doc) {
  var all = 0, hid = 0;
  try {
    var pls = doc.placedItems;
    all = pls.length;
    for (var i = 0; i < pls.length; i++) {
      var it = pls[i], isH = false;
      try { if (it.hidden === true) isH = true; } catch (e1) {}
      if (!isH) {
        var p = null;
        try { p = it.parent; } catch (e2) {}
        var guard = 0;
        while (p && guard++ < 64) {
          var tn = "";
          try { tn = p.typename; } catch (e3) {}
          if (tn === "Layer") {
            try { if (p.visible === false) isH = true; } catch (e4) {}
            break;   // 到图层即止(图层之下不再有祖先)
          }
          try { if (p.hidden === true) isH = true; } catch (e5) {}
          try { p = p.parent; } catch (e6) { break; }
        }
      }
      if (isH) hid++;
    }
  } catch (e0) {}
  return { all: all, hidden: hid };
}

// v8.1: 按需入口 —— 供前端"一键嵌入"确认框取"全部链接图 / 其中隐藏数"。
//   旧版在 runPreflight 末尾**无条件**统计一次(每轮检查都全文档遍历 placedItems),
//   但确认框只有点"嵌入"才看得到 ⇒ 绝大多数检查白跑一次。现改为点嵌入时单独调用。
function pfLinkScope() {
  var res = { ok: false };
  try {
    if (app.documents.length === 0) { res.error = "当前没有打开的文档。"; return pfReturn(res); }
    var c = pfCountAllLinks(app.activeDocument);
    res.ok = true;
    res.all = c.all;
    res.hidden = c.hidden;
  } catch (e) { res.error = "统计链接图失败: " + String(e); }
  return pfReturn(res);
}

// ============================================================
// v8.16: 一键栅格化非本机图稿 —— 卡④按钮
//   口径: 只处理可见 NonNativeItem(自身/祖先组 hidden、图层 visible===false 跳过),
//         与 pfNonNativeOf 的可见判定同源(改判定需两处同步);隐藏对象不动。
//   不可逆: 前端确认框拦截;jsx 端加"新图有效才删原对象"守卫。
//   归位逻辑复制自 pfResampleImages(v8.10 真机验证),独立命名以免影响已验证路径;
//   日后若修正归位算法,两处需同步。
// ============================================================
function pfIsHiddenNN(it) {
  var isH = false;
  try { if (it && it.hidden === true) isH = true; } catch (eH) {}
  if (!isH) {
    var p = null;
    try { p = it.parent; } catch (eP) {}
    var guard = 0;
    while (p && guard++ < 64) {
      var tn = "";
      try { tn = p.typename; } catch (eT) {}
      if (tn === "Layer") {
        try { if (p.visible === false) isH = true; } catch (eL) {}
        break;
      }
      try { if (p.hidden === true) isH = true; } catch (eG) {}
      try { p = p.parent; } catch (ePP) { break; }
    }
  }
  return isH;
}

function pfNNSame(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  try {
    var sa = String(a.toSpecifier()), sb = String(b.toSpecifier());
    if (sa !== "" && sa === sb) return true;
  } catch (eS) {}
  return false;
}

// 仅用于栅格化前找 idx: 身份失配时按 typename + bounds 四值全等兜底
function pfNNFindInPar(par, it) {
  try {
    var gb = it.geometricBounds, pl = par.pageItems;
    for (var i = 0; i < pl.length; i++) {
      var o = pl[i];
      try {
        if (o.typename === it.typename) {
          var og = o.geometricBounds;
          if (og[0] === gb[0] && og[1] === gb[1] && og[2] === gb[2] && og[3] === gb[3]) return i;
        }
      } catch (e1) {}
    }
  } catch (e0) {}
  return -1;
}

// 只用身份比对(=== + toSpecifier),绝不引入 bounds 兜底 —— 原对象未删净时会误判归位
function pfNNInPar(par, ni) {
  try { if (pfNNSame(ni.parent, par)) return true; } catch (e0) {}
  try {
    var pl = par.pageItems;
    for (var i = 0; i < pl.length; i++) {
      try { if (pfNNSame(pl[i], ni)) return true; } catch (e1) {}
    }
  } catch (e2) {}
  return false;
}

// 沿 parent 链找任意祖先剪切组(覆盖"剪切组 > 子组 > 图"的嵌套)
function pfNNInsideClip(it) {
  var p = null;
  try { p = it.parent; } catch (e1) { return false; }
  var gd = 0;
  while (p && gd++ < 40) {
    try { if (p.typename === "GroupItem" && p.clipped === true) return true; } catch (e2) {}
    try { if (p.typename === "Document") return false; } catch (e3) {}
    try { p = p.parent; } catch (e4) { return false; }
  }
  return false;
}

// 剪切组内一律 PLACEATEND(组底): AI 的 PLACEATBEGINNING 是组顶层,会把图放到
// 蒙版路径之上 = 逃逸。非剪切组先按 refNext 锚放回,锚失效退化 PLACEATEND。
function pfNNPlaceBack(ni, par, refNext, inClip) {
  if (!ni || !par) return false;
  if (!inClip) { try { if (pfNNInPar(par, ni)) return true; } catch (e0) {} }
  var lockedChain = [];
  try {
    if (par.locked === true) { lockedChain.push(par); par.locked = false; }
  } catch (eL0) {}
  try {
    var pp = par.parent, gd = 0;
    while (pp && gd++ < 8) {
      try {
        if (pp.typename === "Layer" && pp.locked === true) {
          lockedChain.push(pp); pp.locked = false;
        }
      } catch (eL1) {}
      try { pp = pp.parent; } catch (eL2) { break; }
    }
  } catch (eL3) {}
  var ok = false;
  if (inClip) {
    try {
      ni.move(par, ElementPlacement.PLACEATEND);
      ok = pfNNInPar(par, ni);
    } catch (eMvC) {}
  } else {
    if (refNext) {
      try {
        ni.move(par, ElementPlacement.PLACEBEFORE, refNext);
        ok = pfNNInPar(par, ni);
      } catch (eMv) {}
    }
    if (!ok) {
      try {
        ni.move(par, ElementPlacement.PLACEATEND);
        ok = pfNNInPar(par, ni);
      } catch (eMv2) {}
    }
  }
  for (var lk = 0; lk < lockedChain.length; lk++) {
    try { lockedChain[lk].locked = true; } catch (eL4) {}
  }
  return ok;
}

// 点按钮时现取范围(与 pfLinkScope 同语义: all=总数含隐藏, hidden=其中隐藏数)
function pfNonNativeScope() {
  var res = { ok: false };
  try {
    if (app.documents.length === 0) { res.error = "当前没有打开的文档。"; return pfReturn(res); }
    var col = app.activeDocument.nonNativeItems;
    var all = 0, hid = 0;
    try { all = col.length; } catch (e0) {}
    for (var i = 0; i < all; i++) {
      var it = null;
      try { it = col[i]; } catch (eI) { continue; }
      if (it && pfIsHiddenNN(it)) hid++;
    }
    res.ok = true;
    res.all = all;
    res.hidden = hid;
  } catch (e) { res.error = "统计非本机图稿失败: " + String(e); }
  return pfReturn(res);
}

// v8.17: 排障日志 —— 追加写 %TEMP%/pf_nn_diag.txt,定位"点确定后完全静默"。
function pfNNDiag(line) {
  try {
    var f = new File(Folder.temp.fsName + "/pf_nn_diag.txt");
    f.open("a");
    f.write(new Date().toLocaleTimeString() + " " + String(line) + "\n");
    f.close();
  } catch (e) {}
}

function pfRasterizeNonNative() {
  var res = { ok: false };
  var tEnter = new Date().getTime(); // v8.19: 毫秒级分段计时
  pfNNDiag("=== enter (build " + PF_BUILD + ") ===");
  try {
    if (app.documents.length === 0) {
      res.error = "当前没有打开的文档。"; pfNNDiag("no document"); return pfReturn(res);
    }
    var doc = app.activeDocument;
    pfClearHoverMark(); // v8.11: 执行动作前清掉 hover 色块

    var targets = [], col = null;
    try { col = doc.nonNativeItems; } catch (eC0) {}
    if (col) {
      var lim = col.length;
      for (var i = 0; i < lim; i++) {
        var it0 = null;
        try { it0 = col[i]; } catch (eC1) { continue; }
        if (!it0 || pfIsHiddenNN(it0)) continue; // 隐藏的不动
        targets.push(it0);
      }
    }
    pfNNDiag("targets=" + targets.length + " colLen=" + (col ? col.length : "null"));

    var cmUsedGlobal = "?";
    var done = 0, failed = 0, clipCount = 0, maskFixFailed = 0;
    var failedNames = [], maskFailNames = [];
    for (var t = 0; t < targets.length; t++) {
      var it = targets[t];
      var nm = "";
      try { nm = String(it.name); } catch (eN) {}
      if (!nm) nm = "(非本机图稿" + (t + 1) + ")";

      // 栅格化前记: 父容器 + 原 index + 后一个对象(锚) + 是否在剪切组内
      var par = null, idx = -1, refNext = null, inClip = false;
      try {
        par = it.parent;
        inClip = pfNNInsideClip(it);
        var pl = par.pageItems, plim = pl.length;
        for (var z = 0; z < plim; z++) {
          try { if (pfNNSame(pl[z], it)) { idx = z; break; } } catch (eZ0) { continue; }
        }
        if (idx < 0) idx = pfNNFindInPar(par, it);
        if (idx >= 0 && idx + 1 < plim) refNext = pl[idx + 1];
      } catch (eP) {}

      var ni = null;
      var cmUsed = "?", aaUsed = "?";
      // 若后续仍失败,这条日志用于区分是 options 枚举还是 bounds 参数的问题
      try { pfNNDiag("[" + t + "] src bounds=" + String(it.geometricBounds)); }
      catch (eGB) { pfNNDiag("[" + t + "] src bounds THREW: " + String(eGB)); }
      try {
        var ro = new RasterizeOptions();
        ro.resolution = 300;
        // v8.18 根因: 真机日志 "rasterize THREW: Invalid enumeration value"。
        //   RasterizationColorModel.CMYKMODEL 在部分 AI 版本不是合法枚举值
        //   (v8.8 降采样一直用 DEFAULTCOLORMODEL 所以没触发)。
        //   防御式: 优先 CMYK,被拒绝则退回 DEFAULT(跟随文档颜色模式);
        //   抗锯齿同理。每个属性的实际取值写进日志,不再整体失败。
        try { ro.colorModel = RasterizationColorModel.CMYKMODEL; cmUsed = "CMYKMODEL"; }
        catch (eCM) {
          pfNNDiag("CMYKMODEL rejected: " + String(eCM));
          try { ro.colorModel = RasterizationColorModel.DEFAULTCOLORMODEL; cmUsed = "DEFAULTCOLORMODEL"; }
          catch (eCM2) { cmUsed = "none(" + String(eCM2) + ")"; }
        }
        try { ro.antiAliasingMethod = AntiAliasingMethod.ARTOPTIMIZED; aaUsed = "ARTOPTIMIZED"; }
        catch (eAA) {
          pfNNDiag("ARTOPTIMIZED rejected: " + String(eAA));
          try { ro.antiAliasingMethod = AntiAliasingMethod.NONE; aaUsed = "NONE"; }
          catch (eAA2) { aaUsed = "none(" + String(eAA2) + ")"; }
        }
        ro.transparency = true;
        ro.convertSpotColors = false;  // 尝试保留专色;前端已提示"仍可能转 CMYK"
        ro.convertTextToOutlines = true;
        ro.includeLayers = false;
        ro.padding = 0.0;
        ro.artBoardClipping = false;   // 关闭裁到画板,否则会补一圈透明边
        cmUsedGlobal = cmUsed;
        pfNNDiag("[" + t + "] opts colorModel=" + cmUsed + " antiAlias=" + aaUsed);
        var tRz = new Date().getTime();
        ni = doc.rasterize(it, it.geometricBounds, ro); // 范围必须是对象自身,不是画板
        pfNNDiag("[" + t + "] rasterize cost=" + (new Date().getTime() - tRz) + "ms");
      } catch (eRz) { pfNNDiag("[" + t + "] rasterize THREW: " + String(eRz)); }

      // 空内容守卫: 新图无效/空壳时绝不删原对象 —— 不可逆操作的最高优先级约束
      var gbOk = false;
      try {
        var gb = ni.geometricBounds;
        if (gb && gb.length >= 4 &&
            typeof gb[0] === "number" && typeof gb[1] === "number" &&
            typeof gb[2] === "number" && typeof gb[3] === "number") gbOk = true;
      } catch (eG) {}
      pfNNDiag("[" + t + "] " + nm + " ni=" + (ni ? ni.typename : "null") +
        " boundsOk=" + gbOk + " sameAsSrc=" + pfNNSame(ni, it));
      // v8.17: 去掉 pfNNSame(ni,it) 守卫 —— 原位替换时新旧对象 specifier 可能相同,
      //   曾把成功误判为失败并保留原对象。typename 已足够排除"返回原对象"
      //   (原对象类型是 NonNativeItem,新对象是 RasterItem)。
      if (!ni || ni.typename !== "RasterItem" || !gbOk) {
        try { if (ni) ni.remove(); } catch (eClean) {}
        failed++; failedNames.push(nm);
        continue;
      }

      try { it.remove(); } catch (eRm) {} // 部分版本不会自动移除原对象

      var back = pfNNPlaceBack(ni, par, refNext, inClip);
      pfNNDiag("[" + t + "] placeBack=" + back + " inClip=" + inClip);
      if (!back && inClip) back = pfNNPlaceBack(ni, par, null, true);
      if (inClip) {
        clipCount++;
        if (!back) { maskFixFailed++; maskFailNames.push(nm); }
      }
      // 非剪切组内尽力恢复 z 序(失败只影响叠放,不影响可见范围,不计数)
      if (!inClip && back && refNext) {
        try {
          var pls2 = par.pageItems, p2 = pls2.length, curIdx = -1;
          for (var z2 = 0; z2 < p2; z2++) {
            try { if (pfNNSame(pls2[z2], ni)) { curIdx = z2; break; } } catch (eZ1) {}
          }
          var atRight = (curIdx === idx) ||
            (curIdx >= 0 && curIdx + 1 < p2 && pfNNSame(pls2[curIdx + 1], refNext));
          if (!atRight) ni.move(par, ElementPlacement.PLACEBEFORE, refNext);
        } catch (eMv3) {}
      }
      done++;
    }
    pfNNDiag("loop end done=" + done + " failed=" + failed);

    try { app.redraw(); } catch (eDr) {}
    res.ok = true;
    res.found = targets.length;
    res.done = done;
    res.failed = failed;
    res.failedNames = failedNames;
    res.clipCount = clipCount;
    res.maskFixed = clipCount - maskFixFailed;
    res.maskFixFailed = maskFixFailed;
    res.maskFailNames = maskFailNames;
    res.alert = (failed > 0 || maskFixFailed > 0); // 前端据此把结果走红色长驻错误条
    res.message = "已栅格化 " + done + " 个非本机图稿（300dpi / " +
      (cmUsedGlobal === "DEFAULTCOLORMODEL" ? "文档颜色模式" : "CMYK") + "，透明背景）。" +
      (clipCount > 0 ? " 其中 " + clipCount + " 个位于剪切蒙版内" +
        (maskFixFailed > 0 ? "" : "，已放回原蒙版。") : "") +
      (maskFixFailed > 0 ? " ⚠ " + maskFixFailed + " 个未能放回原蒙版:" + maskFailNames.join("、") +
        " —— 请手动移回（或撤销后重试）。" : "") +
      (failed > 0 ? " 失败 " + failed + " 个（原对象已保留）:" + failedNames.join("、") + "。" : "") +
      (targets.length === 0 ? " 未发现可见的非本机图稿。" : "");
    pfNNDiag("return ok=true " + res.message);
  } catch (err) {
    res.ok = false;
    res.error = "栅格化非本机图稿失败: " + String(err);
    pfNNDiag("FATAL " + res.error);
  }
  pfNNDiag("=== exit total=" + (new Date().getTime() - tEnter) + "ms ===");
  return pfReturn(res);
}

// ============================================================
// 一键嵌入所有链接图片
// v3.6: PDF/AI/EPS 矢量链接用 embed() 会拆成多个矢量对象(分层),
//       改为按 300dpi 栅格化,拼合为单张位图;位图链接(tif/jpg/png/psd)
//       embed() 本身就是单张位图,保持原方式保真。
// ============================================================
function pfEmbedAll() {
  var res = { ok: false };
  try {
    if (app.documents.length === 0) { res.error = "当前没有打开的文档。"; return pfReturn(res); }
    var doc = app.activeDocument;
    pfClearHoverMark(); // v8.11: 执行动作前清掉 hover 色块

    var pls = doc.placedItems;
    var done = 0, failed = 0, flattened = 0;
    var failedNames = []; // v4.6: 失败明细(文件名),便于用户定位问题图
    for (var i = pls.length - 1; i >= 0; i--) {
      var it = pls[i];
      var fp = "";
      try { fp = String(it.file.fsName); } catch (ef) {}
      var name = "";
      try { name = String(it.name); } catch (en2) {}
      if (!name || name === "") name = fp ? fp : "(链接图" + (i + 1) + ")";
      var ext = "";
      var dot = fp.lastIndexOf(".");
      if (dot >= 0) ext = fp.substring(dot + 1).toLowerCase();

      if (ext === "pdf" || ext === "ai" || ext === "eps") {
        // 矢量链接: 栅格化拼合为单张位图(300dpi,印刷标准)
        var okOne = false, wasFlat = false;
        try {
          var ro = new RasterizeOptions();
          ro.resolution = 300;
          ro.colorModel = RasterizationColorModel.DEFAULTCOLORMODEL;
          ro.transparency = true;
          ro.antiAliasingMethod = AntiAliasingMethod.ARTOPTIMIZED;
          ro.convertSpotColors = true;
          ro.convertTextToOutlines = true;
          ro.includeLayers = false;
          ro.padding = 0.0;
          doc.rasterize(it, null, ro);
          okOne = true; wasFlat = true;   // v8.0: 只有真栅格化成功才算"已拼合"
        } catch (er) {
          // v8.0: 栅格化失败回退普通嵌入 —— 对象仍是矢量、并没有被拼合,
          //       所以只计入 done、**不再**计 flattened(旧版会谎报"已拼合为单张位图")
          try { it.embed(); okOne = true; } catch (eb) {}
        }
        if (okOne) { done++; if (wasFlat) flattened++; } else { failed++; failedNames.push(name); }
      } else {
        // 位图链接: embed() 即为单张位图,不损失原始分辨率
        try { it.embed(); done++; } catch (e2) { failed++; failedNames.push(name); }
      }
    }
    res.ok = true;
    res.embedded = done;
    res.failedNames = failedNames;
    res.message = "已嵌入 " + done + " 张链接图" +
      (flattened > 0 ? "(其中 " + flattened + " 张矢量链接已拼合为单张位图)" : "") + "。" +
      (failed > 0 ? " 失败 " + failed + " 张:" + failedNames.join("、") + "。" : "");
  } catch (err) {
    res.ok = false;
    res.error = "嵌入失败: " + String(err);
  }
  return pfReturn(res);
}

// ============================================================
// v8.8: 降到 600 DPI —— 把"有效 PPI > 610 的可见嵌入图"按 600dpi 重采样
// ============================================================
// 口径(用户拍板): ① 只处理嵌入图(RasterItem),链接图不动(否则 embed 断链);
//                 ② 只处理可见(隐藏图层/隐藏组/隐藏对象整棵跳过,与预检一致);
//                 ③ 有效 PPI > 610 才动(600~610 容差,重采样有 ±1 舍入);
//                 ④ 参数写死不弹窗: 600dpi / 透明背景 / 消除锯齿 / 专色转印刷色。
// 实现: 复用 pfEmbedAll 已验证的 doc.rasterize + RasterizeOptions 路径;
//       栅格化后新对象的堆叠位置因版本而异 —— 防御式放回原前后顺序
//       (记原 index 与"后一个对象",新对象不在原位则 PLACEBEFORE 挪回)。
// v8.9/v8.10 修复"剪切蒙版里的图跑到蒙版外"(真机复现):
//   ① v8.9 已修: doc.rasterize 返回对象可能落在图层顶层而非原容器;加了归位、
//      计数上报与锁定容器解锁。但真机仍有逃逸 ——
//   ② v8.10 找到残留根因(关键): PLACEATBEGINNING 在 Illustrator 里是**组顶层**
//      (z-order 最前),而剪切蒙版路径必须位于组内最顶层。把图片放到组顶层 =
//      放到蒙版路径之上 = 图片不再被裁切,视觉上就是"跑出蒙版"。
//      触发条件: refNext 锚失效,或原图是组内最后一项(单图剪切组常如此)⇒
//      refNext=null ⇒ 直接走 PLACEATBEGINNING ⇒ 必逃逸。v8.9 注释"蒙版路径在
//      组首,原图随后"把 z-order 方向搞反了。
//   ③ 另两处加剧误判:
//      (a) 跨桥 === 偶发失配时 pfInPar 误判"已归位",跳过真正的 move;
//      (b) 单图剪切组里原图与蒙版路径的类型/bounds 不同,bounds 兜底可用于
//          定位 idx,但**不能**用于判定 ni 是否归位(原图未删时 bounds 与新图全等),
//          否则会把"根本没归位"误判为成功。
//   ④ v8.10 修复:
//      (a) 对象身份比对统一改 toSpecifier() 字符串(跨桥稳定),不依赖 ===;
//      (b) 剪切组内归位**放弃 refNext 锚,一律 PLACEATEND(组底)** —— 组底必在
//          蒙版路径之下,必定被裁切;多图组牺牲叠放次序但绝不逃逸;
//      (c) 非剪切组兜底也改 PLACEATEND,不再把对象顶到组首;
//      (d) 归位后再次校验在组内,失败计入 res.maskFixFailed 并点名上报。
function pfResampleImages() {
  var res = { ok: false };
  try {
    if (app.documents.length === 0) { res.error = "当前没有打开的文档。"; return pfReturn(res); }
    var doc = app.activeDocument;
    pfClearHoverMark(); // v8.11: 执行动作前清掉 hover 色块

    // ---- 收集目标: 可见层级里的 RasterItem 且有效 PPI > PF_RESO_HIGH ----
    var targets = [];
    function walkResItems(list) {
      var lim = list.length; // v8.8: 长度提到循环外(v8.7.4 同款优化)
      for (var i = 0; i < lim; i++) {
        var it = list[i];
        var hid = false;
        try { if (it.hidden === true) hid = true; } catch (eR1) {}
        if (hid) continue;
        var tn = "";
        try { tn = it.typename; } catch (eR2) {}
        if (tn === "GroupItem") {
          try { walkResItems(it.pageItems); } catch (eR3) {} // 隐藏组上面已 continue,组内照常下钻(含剪切组)
          continue;
        }
        if (tn !== "RasterItem") continue; // 符号/矢量/文字等一律不动
        var ppi = pfPpiOf(it);
        if (ppi > PF_RESO_HIGH) targets.push(it);
      }
    }
    function walkResLayers(lyList) {
      var lim = lyList.length;
      for (var li = 0; li < lim; li++) {
        var ly = lyList[li];
        var vis = true;
        try { if (ly.visible === false) vis = false; } catch (eR4) { vis = false; }
        if (!vis) continue;
        try { walkResItems(ly.pageItems); } catch (eR5) {}
        try { walkResLayers(ly.layers); } catch (eR6) {}
      }
    }
    walkResLayers(doc.layers);

    // v8.10: 跨桥对象身份比对 —— ExtendScript 的 === 对同一底层对象偶发返回 false。
    //   toSpecifier() 返回的标识串稳定,用它兜底;不要用 bounds 判身份
    //   (新栅格图与其源图 bounds 完全相同,会把"没归位"误判为"已归位")。
    function pfSame(a, b) {
      if (a === b) return true;
      try {
        var sa = String(a.toSpecifier()), sb = String(b.toSpecifier());
        if (sa !== "" && sa === sb) return true;
      } catch (eS) {}
      return false;
    }

    // v8.9: 在剪切组里找不到对象时的兜底定位(身份比对失配时):
    //   按 typename + geometricBounds 四值全等匹配。仅用于 rasterize 前找 idx,
    //   那时 ni 尚不存在,不会与源图混淆。
    function pfFindInPar(par, it) {
      try {
        var gb = it.geometricBounds, pl = par.pageItems;
        for (var i = 0; i < pl.length; i++) {
          var o = pl[i];
          try {
            if (o.typename === it.typename) {
              var og = o.geometricBounds;
              if (og[0] === gb[0] && og[1] === gb[1] && og[2] === gb[2] && og[3] === gb[3]) return i;
            }
          } catch (eF1) {}
        }
      } catch (eF0) {}
      return -1;
    }

    // v8.10: ni 是否已在 par 内 —— 只用身份比对(=== + toSpecifier 兜底),
    //   绝不引入 bounds 兜底: 源图未删干净时 bounds 与新图全等,会掩盖逃逸。
    function pfInPar(par, ni) {
      try { if (pfSame(ni.parent, par)) return true; } catch (eI0) {}
      try {
        var plI = par.pageItems;
        for (var iI = 0; iI < plI.length; iI++) {
          try { if (pfSame(plI[iI], ni)) return true; } catch (eI1) {}
        }
      } catch (eI2) {}
      return false;
    }

    // v8.9: 图是否处于某个剪切组的裁剪范围内 —— 沿 parent 链找任意祖先
    //   GroupItem.clipped === true(覆盖"剪切组 > 子组 > 图"的嵌套,
    //   只看直接父容器会漏掉深层嵌套的图)。
    function pfInsideClip(it) {
      var p = null;
      try { p = it.parent; } catch (eC1) { return false; }
      var gd = 0;
      while (p && gd++ < 40) {
        try {
          if (p.typename === "GroupItem" && p.clipped === true) return true;
        } catch (eC2) {}
        try { if (p.typename === "Document") return false; } catch (eC3) {}
        try { p = p.parent; } catch (eC4) { return false; }
      }
      return false;
    }

    // v8.10: 强制把新栅格图放回原容器(含剪切组),返回 true=已确认在 par 内。
    //   ★ 剪切组内一律 PLACEATEND(组底): Illustrator 的 PLACEATBEGINNING 是
    //     **组顶层**(z-order 最前),蒙版路径恰在组顶层 —— 把图放到组顶就等于
    //     跳出蒙版(v8.9 逃逸真因)。组底必在蒙版之下,必定被裁切;多图组牺牲
    //     叠放次序但绝不逃逸。即使 rasterize 已把 ni 放进组内也要重放,
    //     因为它可能正好落在蒙版路径之上。
    //   非剪切组: 先在组内则不动;否则按 refNext 锚放回,锚失效退化 PLACEATEND。
    //   每次 move 后都用 pfInPar 验证,结束后恢复原锁定状态。
    function pfPlaceBack(ni, par, refNext, inClip) {
      if (!ni || !par) return false;
      if (!inClip) { try { if (pfInPar(par, ni)) return true; } catch (eP0) {} }
      // 记录沿途锁定状态 → 解锁(容器锁定时 move 必抛错)
      var lockedChain = [];
      try {
        if (par.locked === true) { lockedChain.push(par); par.locked = false; }
      } catch (eL0) {}
      try {
        var pp = par.parent, gd = 0;
        while (pp && gd++ < 8) {
          try {
            if (pp.typename === "Layer" && pp.locked === true) {
              lockedChain.push(pp);
              pp.locked = false;
            }
          } catch (eL1) {}
          try { pp = pp.parent; } catch (eL2) { break; }
        }
      } catch (eL3) {}
      var ok = false;
      if (inClip) {
        // 剪切组内不使用 refNext 锚: 锚本身可能就是蒙版路径,PLACEBEFORE 它
        // 同样会把图放到蒙版之上。无条件垫底,保证被裁切。
        try {
          ni.move(par, ElementPlacement.PLACEATEND);
          ok = pfInPar(par, ni);
        } catch (eMvC) {}
      } else {
        if (refNext) {
          try {
            ni.move(par, ElementPlacement.PLACEBEFORE, refNext);
            ok = pfInPar(par, ni);
          } catch (eMv) { /* 锚失效 → 落到下面的兜底 */ }
        }
        if (!ok) {
          try {
            ni.move(par, ElementPlacement.PLACEATEND);
            ok = pfInPar(par, ni);
          } catch (eMv2) {}
        }
      }
      // 恢复原锁定状态(无论 move 成败;失败时保持锁定,由上报提示用户手动处理)
      for (var lk = 0; lk < lockedChain.length; lk++) {
        try { lockedChain[lk].locked = true; } catch (eL4) {}
      }
      return ok;
    }

    // ---- 逐张重采样 ----
    var done = 0, failed = 0, maskFixFailed = 0, clipCount = 0;
    var failedNames = [], maskFailNames = [];
    for (var t = 0; t < targets.length; t++) {
      var it = targets[t];
      var nm = "";
      try { nm = String(it.name); } catch (eN) {}
      if (!nm || nm === "") nm = "(嵌入图" + (t + 1) + ")";

      // 栅格化前记: 父容器 + 原 index + "后一个对象"(放回原位的锚) + 是否蒙版内
      var par = null, idx = -1, refNext = null, inClip = false;
      try {
        par = it.parent;
        inClip = pfInsideClip(it); // v8.9: 沿祖先链判,嵌套子组里的图也算蒙版内
        var pl = par.pageItems, plim = pl.length;
        for (var z = 0; z < plim; z++) {
          try { if (pfSame(pl[z], it)) { idx = z; break; } } catch (eZ0) { continue; }
        }
        if (idx < 0) idx = pfFindInPar(par, it); // v8.9: 身份比对失配 → bounds 兜底
        if (idx >= 0 && idx + 1 < plim) refNext = pl[idx + 1];
      } catch (eP) {}

      var ni = null;
      try {
        var ro = new RasterizeOptions();
        ro.resolution = 600;
        ro.colorModel = RasterizationColorModel.DEFAULTCOLORMODEL;
        ro.transparency = true;                            // 保留透明区域(对话框"背景: 透明")
        ro.antiAliasingMethod = AntiAliasingMethod.ARTOPTIMIZED;
        ro.convertSpotColors = true;                       // 专色转印刷色(脚本无法保留,与对话框默认一致)
        ro.includeLayers = false;
        ro.padding = 0.0;
        ro.artBoardClipping = false;                       // v8.8.1: 关闭"裁到画板" —— 不关会以画板为范围补透明边
        // v8.8.1: 范围必须显式传**图片自身边界** —— 传 null 时 AI 默认取画板范围,
        //   每张图都被栅格化成"画板大的透明画布"(实测: 定界框=画板、四周多透明像素)。
        //   一键嵌入那边传 null 是整页 PDF 铺满画板,歪打正着;原位降采样必须用自身 bounds。
        ni = doc.rasterize(it, it.geometricBounds, ro); // 与 pfEmbedAll 同一 API;返回新栅格图
      } catch (eRz) {
        failed++; failedNames.push(nm);
        continue;
      }

      // 防御①: 部分版本原对象不会被自动移除 —— 还在就删(已删则抛错忽略)
      try { it.remove(); } catch (eRm) {}

      // 防御②(v8.9 重写): 校验+强制放回原容器,失败计数上报,绝不静默
      var back = pfPlaceBack(ni, par, refNext, inClip);
      if (!back && inClip) {
        // 蒙版内图片且没放回去 —— 再试一次纯垫底,仍失败才点名
        back = pfPlaceBack(ni, par, null, true);
      }
      if (inClip) {
        clipCount++;
        if (!back) { maskFixFailed++; maskFailNames.push(nm); }
      }

      // 非剪切组内也尽力恢复原 z 序(锚可用且当前不在原位时;失败不计数——
      // 纯图层内的 z 序漂移只影响叠放次序,不影响可见范围,与蒙版逃逸性质不同)
      if (!inClip && back && refNext) {
        try {
          var pls2 = par.pageItems, p2 = pls2.length, curIdx = -1;
          for (var z2 = 0; z2 < p2; z2++) { try { if (pfSame(pls2[z2], ni)) { curIdx = z2; break; } } catch (eZ1) {} }
          var atRight = (curIdx === idx) || (curIdx >= 0 && curIdx + 1 < p2 && pfSame(pls2[curIdx + 1], refNext));
          if (!atRight) ni.move(par, ElementPlacement.PLACEBEFORE, refNext);
        } catch (eMv3) {}
      }
      done++;
    }

    try { app.redraw(); } catch (eDr) {}
    res.ok = true;
    res.found = targets.length;
    res.done = done;
    res.failed = failed;
    res.failedNames = failedNames;
    // v8.9: 剪切蒙版口径上报 —— 面板提示"蒙版内 N 张"与逃逸名单(maskFixed 保留为
    //   "已确认放回"计数,= clipCount - maskFixFailed,消息里不再单独列)
    res.clipCount = clipCount;
    res.maskFixed = clipCount - maskFixFailed;
    res.maskFixFailed = maskFixFailed;
    res.maskFailNames = maskFailNames;
    res.message = "已按 600dpi 重采样 " + done + " 张图片(画面位置不变,像素变少)。" +
      (clipCount > 0 ? " 其中 " + clipCount + " 张位于剪切蒙版内" +
        (maskFixFailed > 0 ? "" : ",已全部放回原蒙版。") : "") +
      (maskFixFailed > 0 ? " ⚠ " + maskFixFailed + " 张未能放回原蒙版:" + maskFailNames.join("、") +
        " —— 请手动移回(或撤销后重试)。" : "") +
      (failed > 0 ? " 失败 " + failed + " 张:" + failedNames.join("、") + "。" : "");
  } catch (err) {
    res.ok = false;
    res.error = "降采样失败: " + String(err);
  }
  return pfReturn(res);
}

// ============================================================
// v8.26: 一键导出印刷 PDF
// 由卡片③/④/⑤勾选决定执行哪些动作:
//   ③字体 → pfOutlineCore(转曲)
//   ④嵌入 → pfEmbedPdfCore(嵌入链接图,矢量链接不栅格化)
//   ⑤分辨率 → PDFSaveOptions 降采样(>610dpi → 600dpi)
// v8.31: showAll 形参保留兼容但导出路径恒按 false 处理 —— 不能因转曲时的
//        「显示全部」把隐藏图层/对象显示出来。
// v8.35: 仅"保持隐藏"不够(Illustrator 仍会把隐藏图层写成 OFF 的 OCG 图层,
//        下游合成丢失 /OCProperties 后会显形);导出前先在副本上调用
//        pfStripHiddenForPdf 彻底删除隐藏图层/对象,再执行勾选动作。
// 在「同目录临时副本」上执行(Illustrator Document 无 duplicate 方法,
// 用 File.copy + app.open 替代;同目录保证相对链接路径不失效),
// 输出到原目录「原名-已转曲.pdf」,关闭副本并删除临时文件,
// 恢复原文档为 activeDocument —— 原文档完全不动。
// ============================================================

// PDF 交付路径的链接图嵌入: 位图与矢量链接都直接 embed(),不栅格化,
// 矢量链接保留矢量(与 pfEmbedAll 的 300dpi 栅格化口径不同,避免印刷发虚)。
function pfEmbedPdfCore(doc) {
  var res = { embedded: 0, vectorKept: 0, failed: 0, failedNames: [], skippedHidden: 0 };
  var pls = doc.placedItems;
  for (var i = pls.length - 1; i >= 0; i--) {
    var it = pls[i];
    // v8.31: 隐藏图层/隐藏组/Ctrl+3 隐藏对象不进 PDF,不嵌入(避免无谓耗时与缺源误报)
    var blk = null;
    try { blk = pfBlockInfo(it); } catch (eB) {}
    if (blk && blk.reason === "hidden") { res.skippedHidden++; continue; }
    var name = "", fp = "";
    try { name = String(it.name); } catch (e1) {}
    try { fp = String(it.file.fsName); } catch (e2) {}
    if (!name) name = fp || ("(链接图" + (i + 1) + ")");
    var ext = "", dot = fp.lastIndexOf(".");
    if (dot >= 0) ext = fp.substring(dot + 1).toLowerCase();
    if (ext === "pdf" || ext === "ai" || ext === "eps") res.vectorKept++;
    try { it.embed(); res.embedded++; }
    catch (e) { res.failed++; res.failedNames.push(name); }
  }
  return res;
}

// ============================================================
// v8.35: 导出前彻底删除副本中的隐藏图层与隐藏对象
// 背景: Illustrator 存 PDF/X-4 时会把隐藏图层写成 OFF 状态的 OCG 图层,
//       内容仍留在 PDF 里;下游合成/转换工具一旦丢失 /OCProperties,
//       隐藏内容(如尺寸标注)就会显形。仅"保持隐藏"不够,必须删除。
// 只在临时副本上调用;失败项点名不静默;空文档守卫防静默产出空白 PDF。
// 返回 { layers, items, unlocked, failed, failedNames, visibleLeft }
// ============================================================
function pfStripHiddenForPdf(doc) {
  var res = { layers: 0, items: 0, unlocked: 0, failed: 0, failedNames: [], emptyKept: 0, visibleLeft: 0 };

  function unlockNode(node) {
    try {
      if (node.locked === true) { node.locked = false; res.unlocked++; return true; }
    } catch (e) {}
    return false;
  }
  function safeName(node, fallback) {
    var n = "";
    try { n = String(node.name); } catch (e) {}
    return n || fallback;
  }

  // v8.36: 图层本身删不掉时(模板层/锁定层/PDF 导入层),清空其内全部对象
  function clearAllItems(container, path) {
    var list = null;
    try { list = container.pageItems; } catch (e) {
      res.failed++;
      res.failedNames.push("图层 " + path + " 内容无法访问");
      pfPdfDiag("STRIP_LAYER_ACCESS_FAIL " + path + " err=" + String(e));
      return;
    }
    for (var i = list.length - 1; i >= 0; i--) {
      var it = null;
      try { it = list[i]; } catch (e2) { continue; }
      var lk = false, tn = "";
      try { lk = (it.locked === true); } catch (e3) {}
      try { tn = String(it.typename); } catch (e4) {}
      var nm = path ? (path + " / " + safeName(it, "(" + tn + ")"))
                    : safeName(it, "(" + tn + ")");
      if (lk) unlockNode(it);
      try { it.remove(); res.items++; }
      catch (eRm) {
        // v8.37: 祖先组/图层锁定同样会报 "Target layer cannot be modified"
        var p = null;
        try { p = it.parent; } catch (eP) {}
        var guard = 0;
        while (p && guard++ < 20) {
          unlockNode(p);
          try { p = p.parent; } catch (eP2) { break; }
        }
        try { it.remove(); res.items++; }
        catch (eRm2) {
          res.failed++;
          res.failedNames.push("对象 " + nm);
          pfPdfDiag("STRIP_ITEM_FAIL " + nm + " err=" + String(eRm2));
        }
      }
    }
  }

  // 1) 隐藏图层(含子图层),从后往前删;可见图层递归检查子图层
  function stripLayers(container, path) {
    var lys = null;
    try { lys = container.layers; } catch (e) { return; }
    for (var i = lys.length - 1; i >= 0; i--) {
      var ly = null;
      try { ly = lys[i]; } catch (e2) { continue; }
      var vis = true;
      try { vis = (ly.visible !== false); } catch (e3) { vis = true; }
      var full = path ? (path + " / " + safeName(ly, "(未命名图层)"))
                      : safeName(ly, "(未命名图层)");
      if (!vis) {
        unlockNode(ly);
        // v8.37: Illustrator 禁止修改/删除隐藏图层("Trying to delete hidden layer" /
        //        "Target layer cannot be modified");副本上必须先临时显示再操作。
        //        后续 remove 成功则整层消失,失败也会清空内容,不会让标注进 PDF。
        try { ly.visible = true; } catch (eVis) {
          pfPdfDiag("STRIP_LAYER_SHOW_FAIL " + full + " err=" + String(eVis));
        }
        try { ly.remove(); res.layers++; continue; }
        catch (eRm) {
          pfPdfDiag("STRIP_LAYER_FAIL " + full + " err=" + String(eRm));
          // v8.36: 模板层/锁定层/PDF 导入层可能不允许 remove();降级清空层内全部对象
          try { ly.isTemplateLayer = false; } catch (eT) {}
          unlockNode(ly);
          clearAllItems(ly, full);
          stripLayers(ly, full);
          try { ly.remove(); res.layers++; continue; }
          catch (eRm2) {
            pfPdfDiag("STRIP_LAYER_KEPT_EMPTY " + full + " err=" + String(eRm2));
            res.emptyKept++;
            try { ly.visible = false; } catch (eH) {} // 空层恢复隐藏
          }
        }
      } else {
        stripLayers(ly, full);
      }
    }
  }
  stripLayers(doc, "");

  // 2) 对象级隐藏(Ctrl+3 / 隐藏组): 递归遍历 pageItems,从后往前删
  function stripItems(container, path) {
    var list = null;
    try { list = container.pageItems; } catch (e) { return; }
    for (var i = list.length - 1; i >= 0; i--) {
      var it = null;
      try { it = list[i]; } catch (e2) { continue; }
      var hid = false, lk = false, tn = "";
      try { hid = (it.hidden === true); } catch (e3) {}
      try { lk = (it.locked === true); } catch (e4) {}
      try { tn = String(it.typename); } catch (e5) {}
      var nm = path ? (path + " / " + safeName(it, "(" + tn + ")"))
                    : safeName(it, "(" + tn + ")");
      if (hid) {
        if (lk) unlockNode(it);
        try { it.remove(); res.items++; continue; }
        catch (eRm) {
          res.failed++;
          res.failedNames.push("对象 " + nm);
          continue;
        }
      }
      if (tn === "GroupItem") {
        if (lk) unlockNode(it); // 组内可能有锁定隐藏对象,副本上先解锁
        stripItems(it, nm);
      }
    }
  }
  stripItems(doc, "");

  // 3) 空内容守卫: 沿 parent 链判隐藏(含祖先组/图层),统计删除后可见对象
  function isHiddenChain(node) {
    var p = node, guard = 0;
    while (p && guard++ < 40) {
      var tn = "";
      try { tn = p.typename; } catch (e1) { break; }
      if (tn === "Document") break;
      try { if (p.visible === false || p.hidden === true) return true; } catch (e2) {}
      try { p = p.parent; } catch (e3) { break; }
    }
    return false;
  }
  function countVisible(container) {
    var n = 0, list = null;
    try { list = container.pageItems; } catch (e) { return 0; }
    for (var i = 0; i < list.length; i++) {
      var it = null;
      try { it = list[i]; } catch (e2) { continue; }
      if (isHiddenChain(it)) continue;
      n++;
      var tn = "";
      try { tn = String(it.typename); } catch (e3) {}
      if (tn === "GroupItem") n += countVisible(it);
    }
    return n;
  }
  res.visibleLeft = countVisible(doc);
  if (res.visibleLeft === 0) {
    // 兜底: 部分版本 doc.pageItems 不含子图层对象,补扫可见图层树
    function countLayerTree(container) {
      var n = 0, sub = null;
      try { sub = container.layers; } catch (e) { return 0; }
      for (var i = 0; i < sub.length; i++) {
        var ly = sub[i], vis = true;
        try { vis = (ly.visible !== false); } catch (e2) {}
        if (!vis) continue;
        n += countVisible(ly);
        n += countLayerTree(ly);
      }
      return n;
    }
    res.visibleLeft = countLayerTree(doc);
  }
  return res;
}

// v8.35: 导出后兜底自检 —— PDF 是否仍含非空的 OFF OCG 图层列表
// 分块扫字节,避免一次性把大 PDF 读入 ExtendScript 字符串;仅告警不阻断。
function pfPdfHasOffOcg(file) {
  var f = new File(file.fsName);
  try {
    if (!f.open("r")) return false;
    f.encoding = "BINARY";
    var hasOC = false, tail = "";
    while (!f.eof) {
      var chunk = f.read(262144);
      if (!chunk || !chunk.length) break;
      var buf = tail + chunk;
      if (!hasOC && buf.indexOf("/OCProperties") >= 0) hasOC = true;
      if (hasOC && /\/OFF\s*\[\s*[^\]\s>]/.test(buf)) { f.close(); return true; }
      tail = buf.substring(buf.length - 64);
    }
    f.close();
  } catch (e) {}
  return false;
}

function pfOneClickPdf(doOutline, doEmbed, doResample, showAll, unlockAll, closeOrig, keepEdit) {
  var res = { ok: false, steps: [] };
  var cDo = (closeOrig === true || closeOrig === 1 || closeOrig === "1");
  var kDo = (keepEdit === true || keepEdit === 1 || keepEdit === "1");
  pfPdfDiag("ENTER outline=" + doOutline + " embed=" + doEmbed + " resample=" + doResample +
    " show=" + showAll + " unlock=" + unlockAll + " closeOrig=" + cDo + " keepEdit=" + kDo);
  if (app.documents.length === 0) {
    res.error = "当前没有打开的文档。";
    pfPdfDiag("ABORT no document");
    return pfReturn(res);
  }
  var orig = app.activeDocument;
  var srcFile = null;
  try { srcFile = orig.fullName; } catch (eF) {}
  pfPdfDiag("SRC " + (srcFile ? String(srcFile.fsName) : "(null)"));
  if (!srcFile || !String(srcFile.fsName)) {
    res.error = "当前文档尚未保存，请先保存后再导出 PDF。";
    pfPdfDiag("ABORT unsaved document");
    return pfReturn(res);
  }
  // 临时副本来自磁盘文件,若当前文档有未保存改动会导出旧版 —— 直接拦下
  try {
    if (orig.saved === false) {
      res.error = "当前文档有未保存的修改，请先保存后再导出 PDF。";
      pfPdfDiag("ABORT unsaved changes");
      return pfReturn(res);
    }
  } catch (eS) {}

  var oDo = (doOutline === true || doOutline === 1 || doOutline === "1");
  var eDo = (doEmbed === true || doEmbed === 1 || doEmbed === "1");
  var rDo = (doResample === true || doResample === 1 || doResample === "1");
  if (!oDo && !eDo && !rDo) {
    res.error = "未勾选卡③字体、卡④嵌入或卡⑤分辨率，无需执行。";
    pfPdfDiag("ABORT no step checked");
    return pfReturn(res);
  }

  var copy = null, savedDlg = null, tmp = null;
  try {
    var base = String(srcFile.name);
    var dot = base.lastIndexOf(".");
    var ext = (dot > 0) ? base.substring(dot) : ".ai";
    if (dot > 0) base = base.substring(0, dot);
    var dir = srcFile.parent;
    var dst = new File(dir.fsName + "/" + base + "-已转曲.pdf");
    var seq = 2;
    while (dst.exists && seq < 100) {
      dst = new File(dir.fsName + "/" + base + "-已转曲_" + seq + ".pdf");
      seq++;
    }
    pfPdfDiag("DST " + String(dst.fsName) + " exists=" + dst.exists);
    if (dst.exists) { res.error = "目标文件已存在且序号用尽，请手动清理后重试。"; return pfReturn(res); }

    savedDlg = app.displayDialogs;
    try { app.displayDialogs = DialogModes.NO; } catch (eD0) {}

    // 同目录临时副本: 与原文件保持相同相对路径,链接图不会失效
    tmp = new File(dir.fsName + "/_pf_tmp_" + (new Date().getTime()) + "_" + base + ext);
    if (!srcFile.copy(tmp)) throw new Error("无法创建临时副本 " + tmp.name);
    pfPdfDiag("TMP_COPY " + String(tmp.fsName));
    copy = app.open(tmp);
    if (!copy) throw new Error("无法打开临时副本 " + tmp.name);
    try { app.activeDocument = copy; } catch (eA) {}
    pfPdfDiag("TMP_OPEN ok");

    // v8.35: 在临时副本上彻底删除隐藏图层/对象,再执行后续导出动作。
    // 原文件与原文档标签页完全不动;副本在 finally 中关闭并删除。
    var st = pfStripHiddenForPdf(copy);
    res.strippedLayers = st.layers;
    res.strippedItems = st.items;
    pfPdfDiag("STRIP layers=" + st.layers + " items=" + st.items +
      " unlocked=" + st.unlocked + " failed=" + st.failed +
      " emptyKept=" + st.emptyKept + " visibleLeft=" + st.visibleLeft);
    if (st.failed > 0) {
      throw new Error("有 " + st.failed + " 处隐藏内容无法删除（" +
        st.failedNames.slice(0, 5).join("、") + (st.failedNames.length > 5 ? " 等" : "") +
        "），已中止导出以防隐藏内容进入 PDF");
    }
    if (st.visibleLeft === 0) {
      throw new Error("删除隐藏内容后文档已无可见对象，已中止导出（原文件未改动）");
    }
    res.steps.push("已删除 " + st.layers + " 个隐藏图层 / " + st.items + " 个隐藏对象" +
      (st.emptyKept > 0 ? "（另清空 " + st.emptyKept + " 个无法移除的空图层）" : ""));

    if (oDo) {
      // v8.31: 导出 PDF 强制 showAll=false —— 隐藏内容不输出 PDF,无需转曲;
      // 若沿用面板「显示全部」会 layer.visible=true,导致隐藏图层被显示进 PDF。
      var o = pfOutlineCore(copy, false, unlockAll);
      res.outlined = o.outlined;
      res.outlineSkipped = o.skipped;
      res.outlineFailed = o.failed;
      res.steps.push("转曲 " + o.outlined + " 个可见文本框" +
        (o.skipped > 0 ? "（跳过 " + o.skipped + " 个隐藏/锁定，保持隐藏）" : "") +
        (o.failed > 0 ? "（失败 " + o.failed + " 个）" : ""));
      pfPdfDiag("OUTLINE done=" + o.outlined + " skip=" + o.skipped + " fail=" + o.failed + " keepHidden=true");
    }
    if (eDo) {
      var e = pfEmbedPdfCore(copy);
      res.embedded = e.embedded;
      res.vectorKept = e.vectorKept;
      res.embedFailed = e.failed;
      res.embedFailedNames = e.failedNames;
      res.steps.push("嵌入 " + e.embedded + " 张可见链接图（矢量链接不栅格化" +
        (e.skippedHidden > 0 ? "，跳过 " + e.skippedHidden + " 张隐藏" : "") + "）" +
        (e.failed > 0 ? "（失败 " + e.failed + " 张：" + e.failedNames.join("、") + "）" : ""));
      pfPdfDiag("EMBED done=" + e.embedded + " vector=" + e.vectorKept + " skipHidden=" +
        e.skippedHidden + " fail=" + e.failed);
    }

    // 印刷交付参数: PDF/X-4(保留活透明与专色)、无损压缩、无 AI 编辑数据
    var po = new PDFSaveOptions();
    try { po.compatibility = PDFCompatibility.ACROBAT8; } catch (eC) {}
    var stdSet = false;
    // v8.34: 「保留 Illustrator 编辑功能」与 PDF/X 标准互斥(PDF/X 禁止嵌入 AI 私有数据),
    // 勾选时自动切标准 PDF(PDFXNONE)并开启 preserveEditability。
    if (kDo) {
      try { po.pDFXStandard = PDFXStandard.PDFXNONE; stdSet = true; } catch (eX0) {}
      po.preserveEditability = true;
    } else {
      try { po.pDFXStandard = PDFXStandard.PDFX42007; stdSet = true; } catch (eX) {
        try { po.pDFXStandard = PDFXStandard.PDFX42010; stdSet = true; } catch (eX2) {}
      }
      po.preserveEditability = false;
    }
    // 卡⑤勾选: 与面板「降到 600 DPI」同口径 —— 有效分辨率 >610dpi 的图降为 600dpi
    if (rDo) {
      var dm = null;
      try { dm = DownsampleMethod.BICUBICDOWNSAMPLE; } catch (eDM) {
        try { dm = DownsampleMethod.AVERAGEDOWNSAMPLE; } catch (eDM2) {}
      }
      po.colorDownsampling = 600;
      po.colorDownsamplingImageThreshold = 610;
      po.grayscaleDownsampling = 600;
      po.grayscaleDownsamplingImageThreshold = 610;
      po.monochromeDownsampling = 600;
      po.monochromeDownsamplingImageThreshold = 610;
      if (dm !== null) {
        try { po.colorDownsamplingMethod = dm; } catch (eM1) {}
        try { po.grayscaleDownsamplingMethod = dm; } catch (eM2) {}
        try { po.monochromeDownsamplingMethod = dm; } catch (eM3) {}
      }
      res.steps.push(">610dpi 图片降到 600dpi（双立方）");
      pfPdfDiag("RESAMPLE 600/610 method=" + String(dm));
    } else {
      po.colorDownsampling = 0;
      po.grayscaleDownsampling = 0;
      po.monochromeDownsampling = 0;
    }
    try { po.colorCompression = CompressionQuality.ZIP8BIT; } catch (eZ1) {}
    try { po.grayscaleCompression = CompressionQuality.ZIP8BIT; } catch (eZ2) {}
    try { po.monochromeCompression = MonochromeCompression.CCIT4; } catch (eZ3) {}
    try { po.viewAfterSaving = false; } catch (eV) {}
    try { po.artboardRange = ""; } catch (eAR) {}
    pfPdfDiag("SAVE opts stdSet=" + stdSet + " std=" + String(po.pDFXStandard) +
      " editable=" + po.preserveEditability + " down=" + po.colorDownsampling +
      " thr=" + po.colorDownsamplingImageThreshold);

    var pdfxOk = !kDo, saveErr = "";
    try {
      copy.saveAs(dst, po);
      if (!dst.exists || dst.length === 0) throw new Error("saveAs 返回后目标文件不存在或为空");
    } catch (eSave) {
      saveErr = String(eSave);
      pfPdfDiag("PDFX_SAVE_FAIL " + saveErr);
      // PDF/X-4 校验失败(如缺输出意图/配置冲突) → 降级为标准 PDF 重试,如实点名
      try { po.pDFXStandard = PDFXStandard.PDFXNONE; } catch (eN) {}
      copy.saveAs(dst, po);
      if (!dst.exists || dst.length === 0) throw new Error("降级保存后目标文件仍不存在或为空");
      pdfxOk = false;
    }
    pfPdfDiag("SAVE_OK " + String(dst.fsName) + " bytes=" + dst.length + " pdfx=" + pdfxOk);
    // v8.35: 兜底自检 —— 导入 PDF 自带 OCG 等非隐藏对象来源仍可能留下 OFF 图层
    var offWarn = pfPdfHasOffOcg(dst);
    res.offLayerWarn = offWarn;
    pfPdfDiag("OFF_OCG_WARN " + offWarn);
    res.ok = true;
    res.pdfx = pdfxOk;
    res.savedPath = dst.fsName;
    res.message = "已导出 " + dst.name + "（" +
      (kDo ? "标准 PDF + 保留 AI 编辑数据（非 PDF/X-4）"
           : (pdfxOk ? "PDF/X-4" : "标准 PDF；PDF/X-4 校验未通过，交印厂前请确认标准")) +
      "）：" + res.steps.join("；") + "。原文件磁盘内容未改动" +
      (cDo ? "，已关闭原文件标签页。" : "。") +
      (offWarn ? " ⚠ 导出 PDF 仍含关闭的 OCG 图层，请复核图层面板。" : "");
  } catch (err) {
    res.ok = false;
    res.error = "导出 PDF 失败: " + String(err);
    pfPdfDiag("FAIL " + String(err));
  } finally {
    if (copy) { try { copy.close(SaveOptions.DONOTSAVECHANGES); } catch (eCl) {} }
    if (tmp && tmp.exists) { try { tmp.remove(); } catch (eRm) {} }
    // v8.32: 仅导出成功才关闭原文件标签页(DONOTSAVECHANGES,不删磁盘文件);
    // 失败时不关,保留用户当前工作上下文。
    if (cDo && res.ok) {
      try {
        orig.close(SaveOptions.DONOTSAVECHANGES);
        pfPdfDiag("CLOSE_ORIG ok");
      } catch (eCO) {
        try { app.activeDocument = orig; } catch (eRst2) {}
        pfPdfDiag("CLOSE_ORIG_FAIL " + String(eCO));
      }
    } else {
      try { app.activeDocument = orig; } catch (eRst) {}
    }
    if (savedDlg !== null) { try { app.displayDialogs = savedDlg; } catch (eD1) {} }
    pfPdfDiag("FINISH ok=" + res.ok);
  }
  return pfReturn(res);
}
