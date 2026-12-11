@echo off
cd /d %~dp0
set CHROME=C:\Program Files (x86)\Google\Chrome\Application\chrome.exe
set BASE=file:///%CD:\=/%/test/harness.html
"%CHROME%" --headless --disable-gpu --no-sandbox --force-prefers-reduced-motion --hide-scrollbars --window-size=1280,900 --virtual-time-budget=9000 --screenshot=design\shots-v1115\downloader.png %BASE%
"%CHROME%" --headless --disable-gpu --no-sandbox --force-prefers-reduced-motion --hide-scrollbars --window-size=1280,900 --virtual-time-budget=9000 --screenshot=design\shots-v1115\result.png %BASE%#result
"%CHROME%" --headless --disable-gpu --no-sandbox --force-prefers-reduced-motion --hide-scrollbars --window-size=1280,900 --virtual-time-budget=9000 --screenshot=design\shots-v1115\error.png %BASE%#error
"%CHROME%" --headless --disable-gpu --no-sandbox --force-prefers-reduced-motion --hide-scrollbars --window-size=1280,900 --virtual-time-budget=9000 --screenshot=design\shots-v1115\queue.png %BASE%#queue
"%CHROME%" --headless --disable-gpu --no-sandbox --force-prefers-reduced-motion --hide-scrollbars --window-size=1280,900 --virtual-time-budget=9000 --screenshot=design\shots-v1115\library.png %BASE%#library
"%CHROME%" --headless --disable-gpu --no-sandbox --force-prefers-reduced-motion --hide-scrollbars --window-size=1280,900 --virtual-time-budget=9000 --screenshot=design\shots-v1115\settings.png %BASE%#settings
dir design\shots-v1115
