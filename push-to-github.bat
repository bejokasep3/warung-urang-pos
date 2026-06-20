@echo off
cd /d "%~dp0"
echo Membersihkan lock file lama (kalau ada)...
if exist .git\index.lock del /f /q .git\index.lock
if exist .git\config.lock del /f /q .git\config.lock
echo.
echo Menambahkan file yang berubah...
git add -A
git commit -m "Update sebelum push ke GitHub"
echo.
echo Menambahkan remote (kalau belum ada)...
git remote add origin https://github.com/bejokasep3/warung-urang-pos.git
echo.
echo Push ke GitHub (warung-urang-pos)...
git push -u origin master
echo.
echo Selesai. Cek https://github.com/bejokasep3/warung-urang-pos
pause
