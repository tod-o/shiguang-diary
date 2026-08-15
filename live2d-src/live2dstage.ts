/**
 * Live2D 舞台控制器（拾光日记 v2）
 *
 * 基于 Live2D Cubism Web SDK 5，封装为浏览器可用的单一组件。
 * 通过 esbuild 与 Cubism Framework 一起打包为 static/live2d/live2d.bundle.js。
 *
 * 用法：
 *   const stage = new Live2DStage();
 *   await stage.init(canvas, { shaderBasePath: "/static/live2d/shaders/" });
 *   await stage.loadModel("/static/live2d/models/Hiyori/Hiyori.model3.json", "/static/live2d/models/Hiyori/");
 *   stage.setTalking(true/false); stage.setPointer(x, y); stage.onTap(x, y);
 *   stage.resume()/pause();
 */

/// <reference path="../../character/CubismSdkForWeb-5-r.5/Core/live2dcubismcore.d.ts" />

import { CubismDefaultParameterId } from "@framework/cubismdefaultparameterid";
import { CubismModelSettingJson } from "@framework/cubismmodelsettingjson";
import { BreathParameterData, CubismBreath } from "@framework/effect/cubismbreath";
import { CubismEyeBlink } from "@framework/effect/cubismeyeblink";
import { CubismLook, LookParameterData } from "@framework/effect/cubismlook";
import { CubismPose } from "@framework/effect/cubismpose";
import { ICubismModelSetting } from "@framework/icubismmodelsetting";
import { CubismIdHandle } from "@framework/id/cubismid";
import { CubismFramework, LogLevel, Option } from "@framework/live2dcubismframework";
import { CubismMatrix44 } from "@framework/math/cubismmatrix44";
import { CubismModel } from "@framework/model/cubismmodel";
import { CubismModelUserData } from "@framework/model/cubismmodeluserdata";
import { CubismUserModel } from "@framework/model/cubismusermodel";
import { CubismPhysics } from "@framework/physics/cubismphysics";
import { ACubismMotion } from "@framework/motion/acubismmotion";
import { CubismBreathUpdater } from "@framework/motion/cubismbreathupdater";
import { CubismEyeBlinkUpdater } from "@framework/motion/cubismeyeblinkupdater";
import { CubismExpressionUpdater } from "@framework/motion/cubismexpressionupdater";
import { CubismLookUpdater } from "@framework/motion/cubismlookupdater";
import { CubismPhysicsUpdater } from "@framework/motion/cubismphysicsupdater";
import { CubismPoseUpdater } from "@framework/motion/cubismposeupdater";
import { CubismUpdateScheduler } from "@framework/motion/cubismupdatescheduler";
import { CubismWebGLOffscreenManager } from "@framework/rendering/cubismoffscreenmanager";

// 与官方 Demo 一致的优先级常量
const PriorityIdle = 1;
const PriorityNormal = 2;
const PriorityForce = 3;

// ----------------------------------------------------------------
// 全局初始化（幂等）
// ----------------------------------------------------------------
const frameworkOption = new Option();
frameworkOption.loggingLevel = LogLevel.LogLevel_Error; // 只显示错误，避免刷屏
let frameworkStarted = false;

function ensureFramework(): void {
  if (frameworkStarted) return;
  CubismFramework.startUp(frameworkOption);
  CubismFramework.initialize();
  frameworkStarted = true;
}

// 模块级共享 fetch 缓存：抽屉与浮动角色两个实例共用，避免重复下载模型
const fetchCache = new Map<string, Promise<ArrayBuffer>>();

function cachedFetch(url: string): Promise<ArrayBuffer> {
  let p = fetchCache.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
      return r.arrayBuffer();
    });
    fetchCache.set(url, p);
  }
  return p;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("texture 加载失败：" + url));
    img.src = url;
  });
}

/**
 * 一个 Live2D 舞台 = 一个 canvas + 一个 WebGL 上下文 + 一个模型实例。
 * 每个机器人对应一个模型；换机器人时调用 loadModel 切换（同 URL 幂等）。
 */
export class Live2DStage extends CubismUserModel {
  /** 模型是否已加载完成、可以渲染 */
  ready = false;
  /** 加载完成回调 */
  onReady: (() => void) | null = null;
  /** 加载失败回调 */
  onError: ((msg: string) => void) | null = null;

  private _canvas: HTMLCanvasElement | null = null;
  private _gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  private _frameBuffer: WebGLFramebuffer | null = null;
  private _shaderPath = "/static/live2d/shaders/";
  private _modelSetting: ICubismModelSetting | null = null;
  private _modelHomeDir = "";
  private _motions = new Map<string, ACubismMotion>();
  private _expressions = new Map<string, ACubismMotion>();
  private _textures: WebGLTexture[] = [];
  private _eyeBlinkIds: CubismIdHandle[] = [];
  private _lipSyncIds: CubismIdHandle[] = [];
  private _updateScheduler: CubismUpdateScheduler;
  private _look: CubismLook | null = null;

  private _idParamAngleX: CubismIdHandle;
  private _idParamAngleY: CubismIdHandle;
  private _idParamAngleZ: CubismIdHandle;
  private _idParamBodyAngleX: CubismIdHandle;

  private _running = false;
  private _raf = 0;
  private _lastFrameAt = 0;
  private _lastPointerAt = 0;
  private _loadedUrl = "";
  private _loading = false;

  private _motionUpdated = false;
  private _motionCount = 0;
  private _allMotionCount = 0;

  private _talking = false;
  private _talkLevel = 0;
  private _mouthPhase = 0;

  constructor() {
    super();
    // 需要框架先启动，才能用 IdManager 取参数 ID
    ensureFramework();

    this._updateScheduler = new CubismUpdateScheduler();
    this._mocConsistency = true;
    this._motionConsistency = true;

    const ids = CubismFramework.getIdManager();
    this._idParamAngleX = ids.getId(CubismDefaultParameterId.ParamAngleX);
    this._idParamAngleY = ids.getId(CubismDefaultParameterId.ParamAngleY);
    this._idParamAngleZ = ids.getId(CubismDefaultParameterId.ParamAngleZ);
    this._idParamBodyAngleX = ids.getId(CubismDefaultParameterId.ParamBodyAngleX);
  }

  // ----------------------------------------------------------------
  // 初始化
  // ----------------------------------------------------------------
  async init(canvas: HTMLCanvasElement, opts: { shaderBasePath?: string } = {}): Promise<void> {
    ensureFramework();
    this._canvas = canvas;
    if (opts.shaderBasePath) this._shaderPath = opts.shaderBasePath;

    const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
    if (!gl) throw new Error("当前浏览器不支持 WebGL");
    this._gl = gl;
    this._frameBuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer;

    this.resize();
  }

  /** 根据 CSS 尺寸 + devicePixelRatio（上限 1.5，省显存与渲染开销）重算画布，并更新 viewport */
  resize(): void {
    if (!this._canvas || !this._gl) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(1, Math.round(this._canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(this._canvas.clientHeight * dpr));
    if (this._canvas.width !== w) this._canvas.width = w;
    if (this._canvas.height !== h) this._canvas.height = h;
    this._gl.viewport(0, 0, this._gl.drawingBufferWidth, this._gl.drawingBufferHeight);
  }

  // ----------------------------------------------------------------
  // 模型加载
  // ----------------------------------------------------------------
  /**
   * 加载模型。modelJsonUrl 与上次相同且已就绪时直接返回（幂等，避免重复加载）。
   */
  async loadModel(modelJsonUrl: string, baseUrl: string): Promise<void> {
    if (this._loadedUrl === modelJsonUrl && this.ready) return;
    if (this._loading) {
      // 等当前加载结束后，若目标仍未加载则继续（简单处理：直接返回，由调用方稍后重试）
      return;
    }
    this._loading = true;
    try {
      this._disposeModel(); // 清掉旧模型（同实例复用，GL 上下文保留）
      this._loadedUrl = modelJsonUrl;
      this._modelHomeDir = baseUrl;
      await this._setupModel(modelJsonUrl);
    } catch (e) {
      const msg = e instanceof Error ? (e.stack || e.message) : String(e);
      if (this.onError) this.onError(msg);
      // 保留失败状态，避免就绪前绘制
      this.ready = false;
    } finally {
      this._loading = false;
    }
  }

  /** 释放当前模型的全部资源（保留 GL 上下文与 managers，便于同实例换模型） */
  private _disposeModel(): void {
    if (!this._modelSetting && !this._moc) return;

    for (const m of this._motions.values()) ACubismMotion.delete(m);
    this._motions.clear();
    for (const m of this._expressions.values()) ACubismMotion.delete(m);
    this._expressions.clear();

    if (this._look) {
      CubismLook.delete(this._look);
      this._look = null;
    }
    if (this._updateScheduler) {
      this._updateScheduler.release();
      this._updateScheduler = new CubismUpdateScheduler();
    }

    CubismPose.delete(this._pose);
    this._pose = null;
    CubismEyeBlink.delete(this._eyeBlink);
    this._eyeBlink = null;
    CubismBreath.delete(this._breath);
    this._breath = null;
    CubismPhysics.delete(this._physics);
    this._physics = null;
    CubismModelUserData.delete(this._modelUserData);
    this._modelUserData = null;

    if (this._moc) {
      this._moc.deleteModel(this._model);
      this._moc.release();
      this._moc = null;
    }
    this._model = null;
    this._modelMatrix = null;
    this._modelSetting = null;

    this.deleteRenderer();
    if (this._gl) {
      for (const t of this._textures) this._gl.deleteTexture(t);
    }
    this._textures = [];

    this._eyeBlinkIds = [];
    this._lipSyncIds = [];
    this._motionCount = 0;
    this._allMotionCount = 0;
    this.ready = false;
    this.pause();
  }

  private async _setupModel(modelJsonUrl: string): Promise<void> {
    const settingBuf = await cachedFetch(modelJsonUrl);
    const setting = new CubismModelSettingJson(settingBuf, settingBuf.byteLength);
    this._modelSetting = setting;

    // ---- 模型（moc3）----
    const mocBuf = await cachedFetch(this._modelHomeDir + setting.getModelFileName());
    super.loadModel(mocBuf, this._mocConsistency);

    // ---- 表情 ----
    const expCount = setting.getExpressionCount();
    for (let i = 0; i < expCount; i++) {
      const name = setting.getExpressionName(i);
      const buf = await cachedFetch(this._modelHomeDir + setting.getExpressionFileName(i));
      const m = this.loadExpression(buf, buf.byteLength, name);
      if (m) this._expressions.set(name, m);
    }
    if (expCount > 0 && this._expressionManager) {
      this._updateScheduler.addUpdatableList(new CubismExpressionUpdater(this._expressionManager));
    }

    // ---- 物理 ----
    if (setting.getPhysicsFileName()) {
      const buf = await cachedFetch(this._modelHomeDir + setting.getPhysicsFileName());
      this.loadPhysics(buf, buf.byteLength);
      if (this._physics) this._updateScheduler.addUpdatableList(new CubismPhysicsUpdater(this._physics));
    }

    // ---- 姿势 ----
    if (setting.getPoseFileName()) {
      const buf = await cachedFetch(this._modelHomeDir + setting.getPoseFileName());
      this.loadPose(buf, buf.byteLength);
      if (this._pose) this._updateScheduler.addUpdatableList(new CubismPoseUpdater(this._pose));
    }

    // ---- 用户数据 ----
    if (setting.getUserDataFile()) {
      const buf = await cachedFetch(this._modelHomeDir + setting.getUserDataFile());
      this.loadUserData(buf, buf.byteLength);
    }

    // ---- 眨眼 ----
    this._eyeBlinkIds = [];
    for (let i = 0; i < setting.getEyeBlinkParameterCount(); i++) {
      this._eyeBlinkIds.push(setting.getEyeBlinkParameterId(i));
    }
    if (this._eyeBlinkIds.length > 0) {
      this._eyeBlink = CubismEyeBlink.create(setting);
      this._updateScheduler.addUpdatableList(
        new CubismEyeBlinkUpdater(() => this._motionUpdated, this._eyeBlink)
      );
    }

    // ---- 呼吸 ----
    this._breath = CubismBreath.create();
    this._breath.setParameters([
      new BreathParameterData(this._idParamAngleX, 0.0, 15.0, 6.5345, 0.5),
      new BreathParameterData(this._idParamAngleY, 0.0, 8.0, 3.5345, 0.5),
      new BreathParameterData(this._idParamAngleZ, 0.0, 10.0, 5.5345, 0.5),
      new BreathParameterData(this._idParamBodyAngleX, 0.0, 4.0, 15.5345, 0.5),
      new BreathParameterData(
        CubismFramework.getIdManager().getId(CubismDefaultParameterId.ParamBreath),
        0.5,
        0.5,
        3.2345,
        1
      ),
    ]);
    this._updateScheduler.addUpdatableList(new CubismBreathUpdater(this._breath));

    // ---- 口型参数 ID（说话时手动驱动，不引入音频依赖）----
    this._lipSyncIds = [];
    for (let i = 0; i < setting.getLipSyncParameterCount(); i++) {
      this._lipSyncIds.push(setting.getLipSyncParameterId(i));
    }

    // ---- 视线跟随 ----
    this._look = CubismLook.create();
    this._look.setParameters([
      new LookParameterData(this._idParamAngleX, 30.0, 0.0, 0.0),
      new LookParameterData(this._idParamAngleY, 0.0, 30.0, 0.0),
      new LookParameterData(this._idParamAngleZ, 0.0, 0.0, -30.0),
      new LookParameterData(this._idParamBodyAngleX, 10.0, 0.0, 0.0),
      new LookParameterData(
        CubismFramework.getIdManager().getId(CubismDefaultParameterId.ParamEyeBallX),
        1.0,
        0.0,
        0.0
      ),
      new LookParameterData(
        CubismFramework.getIdManager().getId(CubismDefaultParameterId.ParamEyeBallY),
        0.0,
        1.0,
        0.0
      ),
    ]);
    this._updateScheduler.addUpdatableList(new CubismLookUpdater(this._look, this._dragManager));

    // ---- 完成 updaters 注册 ----
    this._updateScheduler.sortUpdatableList();

    // ---- 布局 ----
    const layout = new Map<string, number>();
    setting.getLayoutMap(layout);
    this._modelMatrix.setupFromLayout(layout);

    // ---- 预载全部动作（含 Idle / TapBody 等所有分组）----
    const groupCount = setting.getMotionGroupCount();
    this._allMotionCount = 0;
    for (let g = 0; g < groupCount; g++) {
      this._allMotionCount += setting.getMotionCount(setting.getMotionGroupName(g));
    }
    for (let g = 0; g < groupCount; g++) {
      const group = setting.getMotionGroupName(g);
      const count = setting.getMotionCount(group);
      for (let i = 0; i < count; i++) {
        const buf = await cachedFetch(this._modelHomeDir + setting.getMotionFileName(group, i));
        const motion = this.loadMotion(
          buf, buf.byteLength, `${group}_${i}`, null, null,
          setting, group, i, this._motionConsistency
        );
        if (motion) {
          motion.setEffectIds(this._eyeBlinkIds, this._lipSyncIds);
          this._motions.set(`${group}_${i}`, motion);
          this._motionCount++;
        }
      }
    }
    this._motionManager.stopAllMotions();

    // ---- 渲染器 + 着色器 ----
    if (!this._canvas || !this._gl) throw new Error("canvas/gl 未初始化");
    this.createRenderer(this._canvas.width, this._canvas.height);
    // 关键：先告诉渲染器离屏渲染目标尺寸，否则 modelRenderTargetWidth/Height 为
    // undefined，创建离屏纹理尺寸非法 → framebuffer 不完整 → 崩溃
    this.setRenderTargetSize(this._canvas.width, this._canvas.height);
    this.getRenderer().startUp(this._gl);
    this.getRenderer().loadShaders(this._shaderPath);
    this.getRenderer().setIsPremultipliedAlpha(true);

    // ---- 纹理 ----
    const texCount = setting.getTextureCount();
    for (let i = 0; i < texCount; i++) {
      const fileName = setting.getTextureFileName(i);
      if (!fileName) continue;
      await this._loadTexture(i, this._modelHomeDir + fileName);
    }

    this._model.saveParameters();
    this.ready = true;
    if (this.onReady) this.onReady();
    this.resume();
  }

  private async _loadTexture(index: number, url: string): Promise<void> {
    const gl = this._gl;
    if (!gl) return;
    const img = await loadImage(url);
    // 运行时降采样：模型原始纹理是 2048px，而显示尺寸通常 < 600px。
    // 降到 1024 后显存占用降为 1/4、采样开销大幅下降，低配机上收益明显，画质几乎无损失。
    const MAX_TEXTURE = 1024;
    let source: CanvasImageSource = img;
    if (img.width > MAX_TEXTURE || img.height > MAX_TEXTURE) {
      const scale = MAX_TEXTURE / Math.max(img.width, img.height);
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.width * scale));
      c.height = Math.max(1, Math.round(img.height * scale));
      const ctx = c.getContext("2d");
      if (ctx) {
        ctx.drawImage(img, 0, 0, c.width, c.height);
        source = c;
      }
    }
    const tex = gl.createTexture();
    if (!tex) throw new Error("createTexture 失败");
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindTexture(gl.TEXTURE_2D, null);
    this._textures.push(tex);
    this.getRenderer().bindTexture(index, tex);
  }

  // ----------------------------------------------------------------
  // 控制接口
  // ----------------------------------------------------------------
  /** 说话口型：true 开始张嘴说话，false 停止 */
  setTalking(on: boolean): void {
    this._talking = on;
    if (!on) this._mouthPhase = 0;
  }

  /** 播放表情（如 "Smile" / "Angry"），name 不存在时忽略 */
  setExpression(name: string): void {
    const m = this._expressions.get(name);
    if (m && this._expressionManager) this._expressionManager.startMotion(m, false);
  }

  /** 随机播放一个表情（点击头部时） */
  setRandomExpression(): void {
    if (this._expressions.size === 0) return;
    const keys = [...this._expressions.keys()];
    this.setExpression(keys[Math.floor(Math.random() * keys.length)]);
  }

  /**
   * 播放指定分组动作。no 缺省或越界时随机选一个；分组不存在返回 false。
   * 分组通常有 "Idle"（待机）与 "TapBody"（点身体）等。
   */
  playMotion(group: string, no = -1, priority = PriorityNormal): boolean {
    if (!this._modelSetting || !this._model) return false;
    const count = this._modelSetting.getMotionCount(group);
    if (count === 0) return false;
    if (no < 0 || no >= count) no = Math.floor(Math.random() * count);
    const motion = this._motions.get(`${group}_${no}`);
    if (!motion) return false;
    if (priority === PriorityForce) {
      this._motionManager.setReservePriority(priority);
    } else if (!this._motionManager.reserveMotion(priority)) {
      return false;
    }
    this._motionManager.startMotionPriority(motion, false, priority);
    return true;
  }

  /** 随机播放一个非待机动作（优先 TapBody 分组） */
  playRandomMotion(priority = PriorityNormal): boolean {
    if (!this._modelSetting) return false;
    if (this._modelSetting.getMotionCount("TapBody") > 0) {
      return this.playMotion("TapBody", -1, priority);
    }
    const groupCount = this._modelSetting.getMotionGroupCount();
    for (let g = 0; g < groupCount; g++) {
      const group = this._modelSetting.getMotionGroupName(g);
      if (group === "Idle") continue;
      if (this._modelSetting.getMotionCount(group) > 0) {
        return this.playMotion(group, -1, priority);
      }
    }
    return this.playMotion("Idle", -1, priority);
  }

  /** 设置鼠标位置（CSS 像素，相对 canvas），驱动头部/眼球跟随 */
  setPointer(x: number, y: number): void {
    if (!this._canvas) return;
    this._lastPointerAt = performance.now();
    const w = this._canvas.clientWidth || 1;
    const h = this._canvas.clientHeight || 1;
    const aspect = w / h;
    const vx = (x / w - 0.5) * 2 * aspect;
    const vy = -(y / h - 0.5) * 2;
    this.setDragging(vx, vy);
  }

  /** 点击 canvas：头 → 随机表情，身体 → 随机动作 */
  onTap(x: number, y: number): void {
    if (!this.ready) return;
    if (!this._canvas) return;
    const w = this._canvas.clientWidth || 1;
    const h = this._canvas.clientHeight || 1;
    const aspect = w / h;
    const vx = (x / w - 0.5) * 2 * aspect;
    const vy = -(y / h - 0.5) * 2;

    if (this.hitTestArea("Head", vx, vy)) {
      this.setRandomExpression();
    } else if (this.hitTestArea("Body", vx, vy)) {
      this.playRandomMotion();
    }
  }

  private hitTestArea(name: string, x: number, y: number): boolean {
    if (!this._modelSetting || !this._model) return false;
    const count = this._modelSetting.getHitAreasCount();
    for (let i = 0; i < count; i++) {
      if (this._modelSetting.getHitAreaName(i) === name) {
        return this.isHit(this._modelSetting.getHitAreaId(i), x, y);
      }
    }
    return false;
  }

  /** 启动渲染循环 */
  resume(): void {
    if (this._running) return;
    this._running = true;
    this._lastFrameAt = performance.now();
    this._raf = requestAnimationFrame(this._tick);
  }

  /** 停止渲染循环（省电） */
  pause(): void {
    this._running = false;
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = 0;
  }

  /** 释放全部资源 */
  dispose(): void {
    this.pause();
    this._disposeModel();
    if (this._updateScheduler) {
      this._updateScheduler.release();
      this._updateScheduler = null as unknown as CubismUpdateScheduler;
    }
    if (this._gl) {
      this._gl.getExtension("WEBGL_lose_context")?.loseContext();
      this._gl = null;
    }
    this._canvas = null;
    this._loadedUrl = "";
  }

  // ----------------------------------------------------------------
  // 渲染循环
  // ----------------------------------------------------------------
  private _tick = (): void => {
    if (!this._running) return;
    const now = performance.now();
    // 自适应帧率：说话或鼠标刚移动过 → 60fps；纯待机 → 30fps，渲染负载减半
    const highFps = this._talking || now - this._lastPointerAt < 800;
    const interval = highFps ? 1000 / 60 : 1000 / 30;
    if (now - this._lastFrameAt >= interval) {
      const delta = Math.min(0.1, (now - this._lastFrameAt) / 1000);
      this._lastFrameAt = now;
      this._tickOnce(delta);
    }
    this._raf = requestAnimationFrame(this._tick);
  };

  private _tickOnce(delta: number): void {
    if (!this.ready || !this._model || !this._gl || !this._canvas) return;
    const gl = this._gl;

    this.resize();

    // ---- 更新 ----
    this._model.loadParameters();
    this._motionUpdated = false;
    if (this._motionManager.isFinished()) {
      // 无动作播放时回到待机（呼吸/眨眼循环）
      this.startRandomMotion("Idle", PriorityIdle);
    } else {
      this._motionUpdated = this._motionManager.updateMotion(this._model, delta);
    }
    this._model.saveParameters();
    this._updateScheduler.onLateUpdate(this._model, delta);
    this._model.update();

    this._updateMouth(delta);

    // ---- 绘制（透明背景）----
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    CubismWebGLOffscreenManager.getInstance().beginFrameProcess(gl);

    const w = this._canvas.width;
    const h = this._canvas.height;
    const projection = new CubismMatrix44();
    if (this._model.getCanvasWidth() > 1.0 && w < h) {
      this._modelMatrix.setWidth(2.0);
      projection.scale(1.0, w / h);
    } else {
      projection.scale(h / w, 1.0);
    }
    this._drawModel(projection);

    CubismWebGLOffscreenManager.getInstance().endFrameProcess(gl);
    CubismWebGLOffscreenManager.getInstance().releaseStaleRenderTextures(gl);
  }

  private _drawModel(matrix: CubismMatrix44): void {
    if (!this._model || !this._modelMatrix) return;
    matrix.multiplyByMatrix(this._modelMatrix);
    this.getRenderer().setMvpMatrix(matrix);
    if (!this._canvas) return;
    const viewport = [0, 0, this._canvas.width, this._canvas.height];
    this.getRenderer().setRenderState(this._frameBuffer, viewport);
    this.getRenderer().drawModel(this._shaderPath);
  }

  /** 手动驱动口型（LipSync 参数），模仿说话 */
  private _updateMouth(delta: number): void {
    if (this._talking) {
      this._mouthPhase += delta * 20; // 约 3 音节/秒
      this._talkLevel = Math.min(1, this._talkLevel + delta * 8);
    } else {
      this._talkLevel = Math.max(0, this._talkLevel - delta * 12);
    }
    if (this._talkLevel <= 0 || this._lipSyncIds.length === 0) return;

    for (const id of this._lipSyncIds) {
      const idx = this._model.getParameterIndex(id);
      if (idx < 0) continue;
      const min = this._model.getParameterMinimumValue(idx);
      const max = this._model.getParameterMaximumValue(idx);
      const amp = 0.25 + 0.75 * Math.abs(Math.sin(this._mouthPhase));
      const v = min + (max - min) * amp * this._talkLevel;
      this._model.setParameterValueByIndex(idx, v, 1.0);
    }
  }

  private startRandomMotion(group: string, priority: number): void {
    if (!this._modelSetting) return;
    const count = this._modelSetting.getMotionCount(group);
    if (count === 0) return;
    this.playMotion(group, Math.floor(Math.random() * count), priority);
  }
}

// 全局挂载，供 app.js 直接使用
(window as any).Live2DStage = Live2DStage;
