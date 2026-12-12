// require('@/system/FloatButton/FloatButton');
import FloatButton from '@/system/FloatButton/FloatButton';
import schemeDialog from '@/system/schemeDialog';
import script from '@/system/script';
import { showScheduleDialog } from '@/system/Schedule/scheduleDialog';
import { storeCommon } from '@/system/Store/store';
import { isDebugPlayerRunning } from '@/common/toolAuto';
import { triggerDebugReload } from '@/system/debugReload';
// import { myToast } from '@/common/toolAuto';

/**
 * 悬浮按钮，对大柒的悬浮按钮进行封装
 */
export class MyFloaty {
	fb: any;
	init() {
		const storeSettings = storeCommon.get('settings', {});
		const defaultFloat = Array.isArray(storeSettings.defaultFloat) ? storeSettings.defaultFloat : [];
		const trueCount = defaultFloat.filter(item => item.referred === true).length;
		const extraBtnCount = trueCount + (isDebugPlayerRunning() ? 1 : 0);
		if (this.fb) return;
		const self = this;
		this.fb = new FloatButton();
		this.fb.setMenuOpenAngle(180);
		this.fb.setAllButtonSize(30);
		if (extraBtnCount > 2) {
			this.fb.setMenuRadius(46);
		} else if (extraBtnCount > 1) {
			this.fb.setMenuRadius(40);
		} else {
			this.fb.setMenuRadius(34);
		}
		this.fb.setIcon('file://' + files.cwd() + '/assets/img/ay.png');
		this.fb.setColor('#FFFFFF');
		this.fb.setAutoCloseMenuTime(3000);
		// this.fb.addItem('Home')
		//     //设置图标
		//     .setIcon('@drawable/ic_home_black_48dp')
		//     //图标着色
		//     .setTint('#FFFFFF')
		//     //背景颜色
		//     .setColor('#0099FF')
		//     //点击事件
		//     .onClick((_view, _name) => {
		//         script.stop();
		//         var i = new android.content.Intent(activity, activity.class);
		//         i.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
		//         i.addFlags(android.content.Intent.FLAG_ACTIVITY_SINGLE_TOP);
		//         context.startActivity(i);
		//         return false;
		//     });



		const runStopItem = this.fb.addItem('RunStop');
		// 启用复选框属性
		runStopItem.toCheckbox(mUtil => {
			// 未选中样式
			mUtil.icon1('@drawable/ic_play_arrow_black_48dp').tint1('#FFFFFF').color1('#08BC92');
			// 选中样式
			mUtil.icon2('@drawable/ic_stop_black_48dp').tint2('#FFFFFF').color2('#DC1C2C');
		})
			// 设置属性为选中 第一种
			// .setChecked(true, true)
			.onClick((_view, _name, state) => {
				if (state) {
					const storeSettings = storeCommon.get('settings', {});
					if (storeSettings.floaty_scheme_openApp) {
						script.launchRelatedApp();
					}
					script.isPause = false; // 全新启动
					if (script.job?.status === 'running') { // 通过定时任务启动的然后又暂停了，再全新启动的话，需要把job事件完成
						script.job.doDone();
					}
					self.thisRun();
				} else {
					self.thisStop();
				}
				// 返回 true:保持菜单开启 false:关闭菜单
				return false;
			});

		this.fb.addItem('SchemeListMenu')
			// 设置图标
			.setIcon('@drawable/ic_format_indent_increase_black_48dp')
			// 图标着色
			.setTint('#FFFFFF')
			// 背景颜色
			.setColor('#bfc1c0')
			// 点击事件
			.onClick((_view, _name) => {
				script.stop();
				schemeDialog.show(this);
				return false;
			});

		this.fb.addItem('SchemeAutoRun')
			.setIcon('@drawable/ic_playlist_play_black_48dp')
			// 图标着色
			.setTint('#FFFFFF')
			// 背景颜色
			.setColor('#FF9933')
			// 点击事件
			.onClick((_view, _name) => {
				script.stop();
				self.thisRun('autoRun');
				return false;
			});
		if (defaultFloat.find(item => item.floatyName === '截图图标' && item.referred === true)) {
			this.fb.addItem('CapScreen')
				.setIcon('@drawable/ic_landscape_black_48dp')
				// 图标着色
				.setTint('#FFFFFF')
				.setColor('#FF3300')
				.onClick((_view, _name) => {
					threads.start(function () {
						let bmp: any = null;
						let img: any = null;
						try {
							sleep(600);
							script.keepScreen(); // 更新图片
							bmp = script.helperBridge.helper.GetBitmap();
							if (!bmp) {
								script.myToast('截图失败：未获取到图像');
								return;
							}
							img = com.stardust.autojs.core.image.ImageWrapper.ofBitmap(bmp);
							const path = `/sdcard/assttyys/screenshot/${new Date().getTime()}.png`;
							files.ensureDir(path);
							img.saveTo(path);
							media.scanFile(path);
							script.myToast(`截图已保存至${path}`);
						} catch (e) {
							console.error('[MyFloaty] 截图保存失败:', e);
							script.myToast('截图保存失败');
						} finally {
							if (img && typeof img.recycle === 'function') {
								try {
									img.recycle();
								} catch (_e) {
									/* ignore */
								}
							}
							if (bmp && typeof bmp.recycle === 'function') {
								try {
									bmp.recycle();
								} catch (_e) {
									/* ignore */
								}
							}
						}
					});
					return false;
				});
		}
		if (defaultFloat.find(item => item.floatyName === '日志图标' && item.referred === true)) {
			this.fb.addItem('ViewLogConsole')
				.setIcon('@drawable/ic_assignment_black_48dp')
				// 图标着色
				.setTint('#FFFFFF')
				.setColor('#FFCCCC')
				.onClick((_view, _name) => {
					const i = new android.content.Intent(activity, activity.class);
					i.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
					i.addFlags(android.content.Intent.FLAG_ACTIVITY_SINGLE_TOP);
					context.startActivity(i);
					setTimeout(() => {
						app.startActivity('console');
					}, 500);
					return false;
				});
		}

		if ($device.sdkInt >= 23 && defaultFloat.find(item => item.floatyName === '定时图标' && item.referred === true)) { // android 6
			this.fb.addItem('ScheduleList')
				.setIcon('@drawable/ic_list_black_48dp')
				// 图标着色
				.setTint('#FFFFFF')
				.setColor('#FF66CC')
				.onClick((_view, _name) => {
					showScheduleDialog();
				});
		}
		if (isDebugPlayerRunning()) {
			this.fb.addItem('DebugReload')
				.setIcon('@drawable/ic_refresh_black_48dp')
				.setTint('#FFFFFF')
				.setColor('#2196F3')
				.onClick((_view, _name) => {
					triggerDebugReload({
						onBeforeRestart: () => self.destroy(),
					});
					return false;
				});
		}
		const pause = this.fb.addItem('Pause');
		pause.toCheckbox(mUtil => {
			// 未选中样式
			mUtil.icon1('@drawable/ic_pause_black_48dp').tint1('#FFFFFF').color1('#FF4800').rotation1(360);
			// 选中样式
			mUtil.icon2('@drawable/ic_eject_black_48dp').tint2('#FFFFFF').color2('#FF4800').rotation2(90);
		})
			.onClick((_view, _name, state) => {
				if (state) {
					self.thisPause(); // 暂停也会调用的StopCallBack，下面两行不能执行
				} else {
					self.thisRun();
				}
				return false;
			});
		self.fb.hideItem('Pause');
		if (trueCount > 1) {
			this.fb.setAllButtonPadding(8);
		} else {
			this.fb.setAllButtonPadding(6);
		}
		this.fb.getViewUtil('logo').setPadding(0);
		this.fb.setColor('#00000000');
		this.fb.show();

		script.setRunCallback(function () {
			setTimeout(() => {
				if (!self.fb) return;
				try {
					runStopItem.setChecked(true, true);
					pause.setChecked(false, true);
					self.fb.showItem('Pause');
				} catch (_e) {
					// 忽略悬浮窗已销毁后的异常
				}
			}, 100);
			ui.run(function () {
				if (!self.fb) return;
				try {
					const logoView = self.fb.getView('logo');
					if (logoView) {
						// @ts-expect-error d.ts文件问题
						logoView.setColorFilter(colors.argb(255, 0x08, 0xbc, 0x92));
					}
				} catch (_e) {
					// 忽略悬浮窗已销毁后的异常
				}
			});
		});
		script.setStopCallback(function () {
			setTimeout(() => {
				if (!self.fb) return;
				try {
					runStopItem.setChecked(false, true);
					pause.setChecked(true, true);
					if (!script.isPause) self.fb.hideItem('Pause');
				} catch (_e) {
					// 忽略悬浮窗已销毁后的异常
				}
			}, 100);
			ui.run(function () {
				if (!self.fb) return;
				try {
					const logoView = self.fb.getView('logo');
					if (logoView) {
						// @ts-expect-error d.ts文件问题
						logoView.setColorFilter(colors.argb(0, 0, 0, 0));
					}
				} catch (_e) {
					// 忽略悬浮窗已销毁后的异常
				}
			});
		});
	}

	thisRun(type?: string) {
		type = type || 'run';
		if (app.autojs.versionCode >= 8081200) {
			// @ts-expect-error d.ts文件问题
			const capOpt = images.getScreenCaptureOptions();
			if (null == capOpt) {
				// 通过报错来切换图标状态
				script[type](this);
				toastLog('无截图权限');
			} else {
				script[type](this);
			}
		} else {
			script[type](this);
		}
	}

	thisStop() {
		script.stop();
	}

	thisPause() {
		script.pause();
	}

	destroy() {
		const fb = this.fb;
		this.fb = null;
		script.setRunCallback(null);
		script.setStopCallback(() => {
			// 悬浮窗已销毁
		});
		if (fb) {
			try {
				fb.close();
			} catch (e) {
				console.warn('关闭悬浮窗失败:', e);
			}
		}
	}
}

export default new MyFloaty();
