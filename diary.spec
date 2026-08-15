# -*- mode: python ; coding: utf-8 -*-
"""
拾光日记 PyInstaller 打包配置。

用法（在 v2 目录下）：
    pip install -r requirements.txt
    pyinstaller diary.spec

产物输出到 dist/拾光日记/（一个文件夹，含 .exe 与资源），
打包时**不会**包含 data/（个人日记与 API Key），每位使用者首次运行后
自行在设置里填写自己的 DeepSeek API Key。
"""
block_cipher = None

# 前端与 Live2D 资源全部打包进 _internal/static/
datas = [('static', 'static')]

a = Analysis(
    ['app.py'],
    pathex=[],
    binaries=[],
    datas=datas,
    hiddenimports=['requests'],
    hookspath=[],
    runtime_hooks=[],
    excludes=['tkinter'],
    win_no_prefer_redirects=False,
    win_private_assemblies=False,
    cipher=block_cipher,
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='拾光日记',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.zipfiles,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name='拾光日记',
)
