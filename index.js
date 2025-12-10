(function() {
    // 기본값 (프레임 없음 상태)
    const EMPTY_FRAME = {
        top: 0,
        left: 0,
        width: 100,
        height: 100,
        size: 100
    };

    let userFrame = { ...EMPTY_FRAME };
    let charFrame = { ...EMPTY_FRAME };
    let userImageUrl = '';
    let charImageUrl = '';
    let currentTheme = '';
    let currentEditMode = null;
    let isDragging = false;
    let isResizing = false;
    let startX, startY, startLeft, startTop, startWidth, startHeight;

    // SillyTavern의 power_user 객체 접근
    function getPowerUser() {
        try {
            // SillyTavern 전역에서 power_user 찾기
            if (window.SillyTavern && window.SillyTavern.getContext) {
                const context = window.SillyTavern.getContext();
                if (context && context.power_user) return context.power_user;
            }
        } catch (e) {}
        return null;
    }

    function getCurrentTheme() {
        const themeSelect = document.getElementById('themes');
        if (themeSelect) {
            return themeSelect.value || 'default';
        }
        return 'default';
    }

    function getCustomCSS() {
        // 1. power_user.custom_css 시도
        const pu = getPowerUser();
        if (pu && typeof pu.custom_css === 'string') {
            return pu.custom_css;
        }
        // 2. #customCSS textarea에서 가져오기
        const cssTextarea = document.getElementById('customCSS');
        if (cssTextarea) {
            return cssTextarea.value || '';
        }
        return '';
    }

    function setCustomCSS(css) {
        // 1. power_user.custom_css 업데이트
        const pu = getPowerUser();
        if (pu) {
            pu.custom_css = css;
        }
        // 2. #customCSS textarea 업데이트
        const cssTextarea = document.getElementById('customCSS');
        if (cssTextarea) {
            cssTextarea.value = css;
            // change 이벤트 발생시켜 SillyTavern이 감지하도록
            cssTextarea.dispatchEvent(new Event('change', { bubbles: true }));
        }
        // 3. 실제 스타일 적용
        const styleTag = document.getElementById('customCSS-style');
        if (styleTag) {
            styleTag.innerHTML = css;
        }
    }

    // CSS에서 프레임 설정 파싱
    function parseFrameFromCSS(css, isUser) {
        const selector = isUser 
            ? '.mes[is_user="true"] .avatar::before'
            : '.mes:not([is_user="true"]) .avatar::before';
        
        // 해당 셀렉터의 규칙 찾기
        const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(escapedSelector + '\\s*\\{([^}]+)\\}', 's');
        const match = css.match(regex);
        
        if (!match) {
            return { frame: null, imageUrl: '' };
        }
        
        const rules = match[1];
        
        // 각 속성 파싱
        const getNumber = (prop) => {
            const m = rules.match(new RegExp(prop + ':\\s*(-?[\\d.]+)px'));
            return m ? parseFloat(m[1]) : null;
        };
        
        const getPercent = (prop) => {
            const m = rules.match(new RegExp(prop + ':\\s*([\\d.]+)%'));
            return m ? parseFloat(m[1]) : null;
        };
        
        const getUrl = () => {
            const m = rules.match(/background-image:\s*url\(([^)]+)\)/);
            if (m) {
                let url = m[1].trim();
                // 따옴표 제거
                if ((url.startsWith('"') && url.endsWith('"')) || 
                    (url.startsWith("'") && url.endsWith("'"))) {
                    url = url.slice(1, -1);
                }
                return url;
            }
            return '';
        };
        
        const top = getNumber('top');
        const left = getNumber('left');
        const width = getNumber('width');
        const height = getNumber('height');
        const size = getPercent('background-size');
        const imageUrl = getUrl();
        
        // 모든 값이 있어야 유효한 프레임
        if (top !== null && left !== null && width !== null && height !== null && size !== null) {
            return {
                frame: { top, left, width, height, size },
                imageUrl: imageUrl
            };
        }
        
        return { frame: null, imageUrl: '' };
    }

    // CSS에서 프레임 규칙 제거
    function removeFrameFromCSS(css, isUser) {
        const selector = isUser 
            ? '.mes[is_user="true"] .avatar::before'
            : '.mes:not([is_user="true"]) .avatar::before';
        
        const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        // 주석 포함해서 제거
        const regexWithComment = new RegExp(
            '/\\*\\s*(user|User|USER|char|Char|CHAR|유저|캐릭터|사용자|봇|공통).*?프레임.*?\\*/\\s*' + 
            escapedSelector + '\\s*\\{[^}]+\\}', 
            'gs'
        );
        css = css.replace(regexWithComment, '');
        
        // 주석 없이 셀렉터만 있는 경우
        const regexWithoutComment = new RegExp(escapedSelector + '\\s*\\{[^}]+\\}', 'gs');
        css = css.replace(regexWithoutComment, '');
        
        return css.trim();
    }

    // CSS에 프레임 규칙 추가
    function addFrameToCSS(css, isUser, frame, imageUrl) {
        if (!imageUrl) return css; // 이미지 URL 없으면 추가 안함
        
        const comment = isUser ? '/* User 프레임 */' : '/* Char 프레임 */';
        const selector = isUser 
            ? '.mes[is_user="true"] .avatar::before'
            : '.mes:not([is_user="true"]) .avatar::before';
        
        const newRule = `
${comment}
${selector} {
  content: "";
  position: absolute;
  top: ${frame.top}px;
  left: ${frame.left}px;
  width: ${frame.width}px;
  height: ${frame.height}px;
  background-image: url(${imageUrl});
  background-size: ${frame.size}%;
  background-repeat: no-repeat;
  z-index: 10;
  pointer-events: none;
}`;
        
        return css + '\n' + newRule;
    }

    // 테마 CSS에서 설정 로드
    function loadSettingsFromCSS() {
        currentTheme = getCurrentTheme();
        const css = getCustomCSS();
        
        // User 프레임 파싱
        const userResult = parseFrameFromCSS(css, true);
        if (userResult.frame) {
            userFrame = { ...userResult.frame };
            userImageUrl = userResult.imageUrl;
        } else {
            userFrame = { ...EMPTY_FRAME };
            userImageUrl = '';
        }
        
        // Char 프레임 파싱
        const charResult = parseFrameFromCSS(css, false);
        if (charResult.frame) {
            charFrame = { ...charResult.frame };
            charImageUrl = charResult.imageUrl;
        } else {
            charFrame = { ...EMPTY_FRAME };
            charImageUrl = '';
        }
    }

    // 설정을 테마 CSS에 저장
    function saveSettingsToCSS() {
        let css = getCustomCSS();
        
        // 기존 프레임 규칙 제거
        css = removeFrameFromCSS(css, true);
        css = removeFrameFromCSS(css, false);
        
        // 새 프레임 규칙 추가 (이미지 URL이 있을 때만)
        if (userImageUrl) {
            css = addFrameToCSS(css, true, userFrame, userImageUrl);
        }
        if (charImageUrl) {
            css = addFrameToCSS(css, false, charFrame, charImageUrl);
        }
        
        // CSS 저장
        setCustomCSS(css);
    }

    function onThemeChange() {
        // 약간의 딜레이 후 새 테마 CSS 로드 (테마 적용 시간 고려)
        setTimeout(() => {
            loadSettingsFromCSS();
            updateAllInputs();
            updateThemeDisplay();
            applyPreviewCSS();
        }, 300);
    }

    function updateThemeDisplay() {
        const themeDisplay = document.getElementById('frame-current-theme');
        if (themeDisplay) {
            themeDisplay.textContent = currentTheme || 'default';
        }
    }

    function updateAllInputs() {
        updateInputs();
        updateImageUrlInputs();
    }

    function updateImageUrlInputs() {
        const userInput = document.getElementById('frame-user-image-url');
        const charInput = document.getElementById('frame-char-image-url');
        if (userInput) userInput.value = userImageUrl;
        if (charInput) charInput.value = charImageUrl;
    }

    function setupThemeChangeListener() {
        const themeSelect = document.getElementById('themes');
        if (themeSelect) {
            themeSelect.addEventListener('change', onThemeChange);
        }
    }

    // 미리보기용 CSS (편집 중 실시간 반영)
    function applyPreviewCSS() {
        let styleEl = document.getElementById('frame-editor-dynamic-style');
        if (!styleEl) {
            styleEl = document.createElement('style');
            styleEl.id = 'frame-editor-dynamic-style';
            document.head.appendChild(styleEl);
        }
        
        let css = '';
        if (userImageUrl) {
            css += `
.mes[is_user="true"] .avatar::before {
  content: "";
  position: absolute;
  top: ${userFrame.top}px;
  left: ${userFrame.left}px;
  width: ${userFrame.width}px;
  height: ${userFrame.height}px;
  background-image: url(${userImageUrl});
  background-size: ${userFrame.size}%;
  background-repeat: no-repeat;
  z-index: 10;
  pointer-events: none;
}`;
        }
        if (charImageUrl) {
            css += `
.mes:not([is_user="true"]) .avatar::before {
  content: "";
  position: absolute;
  top: ${charFrame.top}px;
  left: ${charFrame.left}px;
  width: ${charFrame.width}px;
  height: ${charFrame.height}px;
  background-image: url(${charImageUrl});
  background-size: ${charFrame.size}%;
  background-repeat: no-repeat;
  z-index: 10;
  pointer-events: none;
}`;
        }
        styleEl.textContent = css;
    }

    function generateCSS() {
        let css = '';
        if (userImageUrl) {
            css += `/* User 프레임 */
.mes[is_user="true"] .avatar::before {
  content: "";
  position: absolute;
  top: ${userFrame.top}px;
  left: ${userFrame.left}px;
  width: ${userFrame.width}px;
  height: ${userFrame.height}px;
  background-image: url(${userImageUrl});
  background-size: ${userFrame.size}%;
  background-repeat: no-repeat;
  z-index: 10;
  pointer-events: none;
}

`;
        }
        if (charImageUrl) {
            css += `/* Char 프레임 */
.mes:not([is_user="true"]) .avatar::before {
  content: "";
  position: absolute;
  top: ${charFrame.top}px;
  left: ${charFrame.left}px;
  width: ${charFrame.width}px;
  height: ${charFrame.height}px;
  background-image: url(${charImageUrl});
  background-size: ${charFrame.size}%;
  background-repeat: no-repeat;
  z-index: 10;
  pointer-events: none;
}`;
        }
        return css || '/* 프레임이 설정되지 않았습니다 */';
    }

    function createUI() {
        const panelHTML = `
            <div id="frame-editor-panel" class="frame-editor-panel">
                <div class="frame-editor-header">
                    <h3>🖼️ Frame Editor</h3>
                    <button id="frame-editor-toggle" class="frame-editor-btn-close">✕</button>
                </div>
                <div class="frame-editor-content">
                    <div class="frame-editor-section" style="background: rgba(233,69,96,0.1); padding: 8px; border-radius: 5px; margin-bottom: 15px;">
                        <label style="color: #e94560; font-weight: bold;">현재 테마</label>
                        <div id="frame-current-theme" style="font-size: 13px; color: #fff; margin-top: 3px;">${currentTheme || 'loading...'}</div>
                        <div style="font-size: 11px; color: #888; margin-top: 5px;">설정은 테마의 Custom CSS에 저장됩니다</div>
                    </div>
                    
                    <div class="frame-editor-section">
                        <label>User 프레임 이미지 URL <span style="color:#888; font-size:11px;">(비우면 프레임 없음)</span></label>
                        <input type="text" id="frame-user-image-url" value="${userImageUrl}" placeholder="https://... 또는 비워두기">
                        <label style="margin-top:10px;">Char 프레임 이미지 URL <span style="color:#888; font-size:11px;">(비우면 프레임 없음)</span></label>
                        <input type="text" id="frame-char-image-url" value="${charImageUrl}" placeholder="https://... 또는 비워두기">
                    </div>
                    
                    <div class="frame-editor-section">
                        <h4>편집 모드</h4>
                        <div class="frame-editor-mode-buttons">
                            <button id="frame-edit-user" class="frame-editor-btn frame-editor-mode-btn">User 프레임 편집</button>
                            <button id="frame-edit-char" class="frame-editor-btn frame-editor-mode-btn">Char 프레임 편집</button>
                            <button id="frame-edit-stop" class="frame-editor-btn frame-editor-btn-danger">편집 종료</button>
                        </div>
                    </div>
                    
                    <div class="frame-editor-section">
                        <h4>User 프레임</h4>
                        <div class="frame-editor-grid">
                            <div>
                                <label>Top</label>
                                <input type="number" id="user-top" value="${userFrame.top}">
                            </div>
                            <div>
                                <label>Left</label>
                                <input type="number" id="user-left" value="${userFrame.left}">
                            </div>
                            <div>
                                <label>Width</label>
                                <input type="number" id="user-width" value="${userFrame.width}">
                            </div>
                            <div>
                                <label>Height</label>
                                <input type="number" id="user-height" value="${userFrame.height}">
                            </div>
                            <div>
                                <label>Size (%)</label>
                                <input type="number" id="user-size" value="${userFrame.size}" step="0.1">
                            </div>
                        </div>
                    </div>
                    
                    <div class="frame-editor-section">
                        <h4>Char 프레임</h4>
                        <div class="frame-editor-grid">
                            <div>
                                <label>Top</label>
                                <input type="number" id="char-top" value="${charFrame.top}">
                            </div>
                            <div>
                                <label>Left</label>
                                <input type="number" id="char-left" value="${charFrame.left}">
                            </div>
                            <div>
                                <label>Width</label>
                                <input type="number" id="char-width" value="${charFrame.width}">
                            </div>
                            <div>
                                <label>Height</label>
                                <input type="number" id="char-height" value="${charFrame.height}">
                            </div>
                            <div>
                                <label>Size (%)</label>
                                <input type="number" id="char-size" value="${charFrame.size}" step="0.1">
                            </div>
                        </div>
                    </div>
                    
                    <div class="frame-editor-section">
                        <button id="frame-copy-to-char" class="frame-editor-btn">User → Char 복사</button>
                        <button id="frame-apply" class="frame-editor-btn frame-editor-btn-primary">💾 테마에 저장</button>
                        <button id="frame-copy-css" class="frame-editor-btn">CSS 복사</button>
                        <button id="frame-remove-frames" class="frame-editor-btn frame-editor-btn-danger">프레임 제거</button>
                    </div>
                </div>
            </div>
        `;

        const container = document.createElement('div');
        container.innerHTML = panelHTML;
        document.body.appendChild(container.firstElementChild);

        const toggleBtn = document.createElement('button');
        toggleBtn.id = 'frame-editor-main-toggle';
        toggleBtn.className = 'frame-editor-toggle-btn';
        toggleBtn.innerHTML = '🖼️';
        toggleBtn.title = 'Frame Editor';
        document.body.appendChild(toggleBtn);

        attachEventListeners();
    }

    function attachEventListeners() {
        document.getElementById('frame-editor-main-toggle').addEventListener('click', () => {
            const panel = document.getElementById('frame-editor-panel');
            panel.classList.toggle('visible');
            // 패널 열 때 현재 테마 CSS에서 다시 로드
            if (panel.classList.contains('visible')) {
                loadSettingsFromCSS();
                updateAllInputs();
                updateThemeDisplay();
            }
        });

        document.getElementById('frame-editor-toggle').addEventListener('click', () => {
            document.getElementById('frame-editor-panel').classList.remove('visible');
        });

        // 이미지 URL 변경 시 실시간 반영
        document.getElementById('frame-user-image-url').addEventListener('input', (e) => {
            userImageUrl = e.target.value.trim();
            applyPreviewCSS();
        });
        
        document.getElementById('frame-char-image-url').addEventListener('input', (e) => {
            charImageUrl = e.target.value.trim();
            applyPreviewCSS();
        });

        document.getElementById('frame-edit-user').addEventListener('click', () => {
            if (!userImageUrl) {
                alert('먼저 User 프레임 이미지 URL을 입력해주세요.');
                return;
            }
            startEditMode('user');
        });
        document.getElementById('frame-edit-char').addEventListener('click', () => {
            if (!charImageUrl) {
                alert('먼저 Char 프레임 이미지 URL을 입력해주세요.');
                return;
            }
            startEditMode('char');
        });
        document.getElementById('frame-edit-stop').addEventListener('click', stopEditMode);

        ['user', 'char'].forEach(type => {
            ['top', 'left', 'width', 'height', 'size'].forEach(prop => {
                document.getElementById(`${type}-${prop}`).addEventListener('input', (e) => {
                    const frame = type === 'user' ? userFrame : charFrame;
                    frame[prop] = parseFloat(e.target.value) || 0;
                    applyPreviewCSS();
                });
            });
        });

        document.getElementById('frame-copy-to-char').addEventListener('click', () => {
            charFrame = {...userFrame};
            charImageUrl = userImageUrl;
            updateAllInputs();
            applyPreviewCSS();
        });

        document.getElementById('frame-apply').addEventListener('click', () => {
            saveSettingsToCSS();
            alert('프레임 설정이 테마의 Custom CSS에 저장되었습니다!\n\n테마를 영구 저장하려면 User Settings > UI Theme > 💾 버튼을 클릭하세요.');
        });

        document.getElementById('frame-copy-css').addEventListener('click', () => {
            navigator.clipboard.writeText(generateCSS());
            alert('CSS 코드가 클립보드에 복사되었습니다!');
        });

        document.getElementById('frame-remove-frames').addEventListener('click', () => {
            if (confirm('현재 테마에서 모든 프레임을 제거하시겠습니까?')) {
                userImageUrl = '';
                charImageUrl = '';
                userFrame = { ...EMPTY_FRAME };
                charFrame = { ...EMPTY_FRAME };
                updateAllInputs();
                saveSettingsToCSS();
                applyPreviewCSS();
                alert('프레임이 제거되었습니다.');
            }
        });
    }

    function updateInputs() {
        ['user', 'char'].forEach(type => {
            const frame = type === 'user' ? userFrame : charFrame;
            ['top', 'left', 'width', 'height', 'size'].forEach(prop => {
                const el = document.getElementById(`${type}-${prop}`);
                if (el) el.value = frame[prop];
            });
        });
    }

    function startEditMode(mode) {
        currentEditMode = mode;
        stopEditMode();
        
        const overlay = document.createElement('div');
        overlay.id = 'frame-editor-overlay';
        overlay.className = 'frame-editor-overlay';
        
        const frame = mode === 'user' ? userFrame : charFrame;
        const currentImageUrl = mode === 'user' ? userImageUrl : charImageUrl;
        
        overlay.innerHTML = `
            <div class="frame-editor-preview" id="frame-preview" style="
                position: absolute;
                top: ${frame.top}px;
                left: ${frame.left}px;
                width: ${frame.width}px;
                height: ${frame.height}px;
                border: 3px solid ${mode === 'user' ? '#00ff00' : '#ff00ff'};
                cursor: move;
                box-shadow: 0 0 20px ${mode === 'user' ? '#00ff00' : '#ff00ff'};
            ">
                <div style="
                    width: 100%;
                    height: 100%;
                    background-image: url(${currentImageUrl});
                    background-size: ${frame.size}%;
                    background-repeat: no-repeat;
                    background-position: center;
                    opacity: 0.7;
                "></div>
                <div class="frame-editor-resize-handle" style="
                    position: absolute;
                    bottom: 0;
                    right: 0;
                    width: 20px;
                    height: 20px;
                    background: ${mode === 'user' ? '#00ff00' : '#ff00ff'};
                    cursor: nwse-resize;
                "></div>
            </div>
            <div style="
                position: fixed;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                background: rgba(0,0,0,0.9);
                color: white;
                padding: 20px;
                border-radius: 10px;
                font-size: 18px;
                pointer-events: none;
                z-index: 10001;
            ">
                ${mode === 'user' ? 'User' : 'Char'} 프레임 편집 중...<br>
                <small>드래그로 이동 | 우측 하단 핸들로 크기 조절 | ESC로 종료</small>
            </div>
        `;
        
        document.body.appendChild(overlay);
        
        const preview = document.getElementById('frame-preview');
        const handle = preview.querySelector('.frame-editor-resize-handle');
        
        preview.addEventListener('mousedown', (e) => {
            if (e.target === handle) return;
            isDragging = true;
            startX = e.clientX;
            startY = e.clientY;
            startLeft = frame.left;
            startTop = frame.top;
            e.preventDefault();
        });
        
        handle.addEventListener('mousedown', (e) => {
            isResizing = true;
            startX = e.clientX;
            startY = e.clientY;
            startWidth = frame.width;
            startHeight = frame.height;
            e.preventDefault();
            e.stopPropagation();
        });
        
        document.addEventListener('mousemove', handleMouseMove);
        document.addEventListener('mouseup', handleMouseUp);
        document.addEventListener('keydown', handleEscKey);
    }

    function handleMouseMove(e) {
        if (isDragging) {
            const frame = currentEditMode === 'user' ? userFrame : charFrame;
            frame.left = startLeft + (e.clientX - startX);
            frame.top = startTop + (e.clientY - startY);
            updatePreview();
            updateInputs();
            applyPreviewCSS();
        } else if (isResizing) {
            const frame = currentEditMode === 'user' ? userFrame : charFrame;
            frame.width = Math.max(50, startWidth + (e.clientX - startX));
            frame.height = Math.max(50, startHeight + (e.clientY - startY));
            updatePreview();
            updateInputs();
            applyPreviewCSS();
        }
    }

    function handleMouseUp() {
        isDragging = false;
        isResizing = false;
    }

    function handleEscKey(e) {
        if (e.key === 'Escape') {
            stopEditMode();
        }
    }

    function updatePreview() {
        const preview = document.getElementById('frame-preview');
        if (!preview) return;
        
        const frame = currentEditMode === 'user' ? userFrame : charFrame;
        preview.style.top = frame.top + 'px';
        preview.style.left = frame.left + 'px';
        preview.style.width = frame.width + 'px';
        preview.style.height = frame.height + 'px';
        
        const bg = preview.querySelector('div');
        if (bg) bg.style.backgroundSize = frame.size + '%';
    }

    function stopEditMode() {
        const overlay = document.getElementById('frame-editor-overlay');
        if (overlay) overlay.remove();
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
        document.removeEventListener('keydown', handleEscKey);
        currentEditMode = null;
        isDragging = false;
        isResizing = false;
    }

    // 초기화
    function init() {
        loadSettingsFromCSS();
        createUI();
        applyPreviewCSS();
        setupThemeChangeListener();
        updateThemeDisplay();
    }

    // DOM이 준비되면 초기화
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        // 약간의 딜레이로 SillyTavern이 먼저 로드되도록
        setTimeout(init, 500);
    }
})();
