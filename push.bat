@echo off
cd /d C:\Users\Caldera\connectpay-checkout
"C:\Program Files\Git\cmd\git.exe" config user.email "sramos-pix@github.com"
"C:\Program Files\Git\cmd\git.exe" config user.name "sramos-pix"
"C:\Program Files\Git\cmd\git.exe" add .
"C:\Program Files\Git\cmd\git.exe" commit -m "initial commit"
"C:\Program Files\Git\cmd\git.exe" push -u origin main
echo DONE
