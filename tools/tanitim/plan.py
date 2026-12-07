from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A3, landscape
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
pdfmetrics.registerFont(TTFont('DV','/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'))
pdfmetrics.registerFont(TTFont('DVB','/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'))
W,H=landscape(A3)
c=canvas.Canvas('/tmp/vid/A-101.pdf',pagesize=(W,H))
c.setTitle('A-101 Zemin Kat Mimari')
# çerçeve
c.setLineWidth(1.2); c.rect(20,20,W-40,H-40)
# aks
ax=[110,330,560,790,1010]; ay=[150,400,650]
c.setStrokeColorRGB(.7,.7,.7); c.setLineWidth(.5); c.setDash(8,4)
for x in ax: c.line(x,90,x,H-70)
for y in ay: c.line(60,y,W-150,y)
c.setDash()
c.setFont('DV',11); c.setFillColorRGB(.4,.4,.4)
for i,x in enumerate(ax): c.circle(x,H-58,11); c.drawCentredString(x,H-62,str(i+1))
for i,y in enumerate(ay): c.circle(48,y,11); c.drawCentredString(48,y-4,'CBA'[i])
c.setStrokeColorRGB(.1,.1,.1)
# dış duvar (kalın, çift)
def wall(x1,y1,x2,y2,t=14):
    c.setFillColorRGB(.25,.25,.25)
    if x1==x2: c.rect(x1-t/2,min(y1,y2)-t/2,t,abs(y2-y1)+t,stroke=0,fill=1)
    else: c.rect(min(x1,x2)-t/2,y1-t/2,abs(x2-x1)+t,t,stroke=0,fill=1)
X0,X1,Y0,Y1=110,1010,150,650
for s in [(X0,Y0,X1,Y0),(X0,Y1,X1,Y1),(X0,Y0,X0,Y1),(X1,Y0,X1,Y1)]: wall(*s)
for s in [(330,400,330,650),(560,150,560,650),(790,150,790,400),(110,400,560,400),(560,400,1010,400),(790,520,1010,520)]: wall(*s,t=8)
# kapı boşlukları + yaylar
c.setFillColorRGB(1,1,1)
def door(x,y,horiz,w=60,swing=1):
    if horiz: c.rect(x,y-6,w,12,stroke=0,fill=1); c.setStrokeColorRGB(.3,.3,.3); c.setLineWidth(.8); c.line(x,y,x,y+swing*w); c.arc(x-w,y-w,x+w,y+w,0 if swing>0 else 270,90)
    else: c.rect(x-6,y,12,w,stroke=0,fill=1); c.setStrokeColorRGB(.3,.3,.3); c.setLineWidth(.8); c.line(x,y,x+swing*w,y); c.arc(x-w,y-w,x+w,y+w,0,90)
    c.setFillColorRGB(1,1,1)
door(200,400,True); door(420,400,True,swing=-1); door(640,400,True); door(560,250,False); door(850,520,True,50); door(880,400,True,50,-1)
# pencereler
c.setStrokeColorRGB(.2,.4,.7); c.setLineWidth(2)
for x1,x2 in [(160,280),(390,500),(620,740),(850,960)]:
    c.setFillColorRGB(1,1,1); c.rect(x1,Y1-7,x2-x1,14,stroke=0,fill=1); c.line(x1,Y1-3,x2,Y1-3); c.line(x1,Y1+3,x2,Y1+3)
for x1,x2 in [(160,280),(620,740)]:
    c.rect(x1,Y0-7,x2-x1,14,stroke=0,fill=1); c.line(x1,Y0-3,x2,Y0-3); c.line(x1,Y0+3,x2,Y0+3)
# mahal adları
c.setFillColorRGB(.15,.15,.15)
rooms=[('SALON',445,540,'32,40 m²'),('YATAK ODASI',220,540,'14,80 m²'),('MUTFAK',675,540,'12,60 m²'),('YATAK ODASI',900,600,'11,20 m²'),('BANYO',900,460,'5,40 m²'),('ANTRE',335,280,'9,60 m²'),('ÇOCUK ODASI',675,280,'12,10 m²'),('DEPO',900,280,'3,80 m²')]
for n,x,y,a in rooms:
    c.setFont('DVB',13); c.drawCentredString(x,y,n); c.setFont('DV',10); c.setFillColorRGB(.4,.4,.4); c.drawCentredString(x,y-15,a); c.setFillColorRGB(.15,.15,.15)
# ölçü çizgileri
c.setStrokeColorRGB(.45,.45,.45); c.setLineWidth(.6); c.setFont('DV',9)
for i in range(len(ax)-1):
    a,b=ax[i],ax[i+1]; y=H-95; c.line(a,y,b,y); c.line(a,y-5,a,y+5); c.line(b,y-5,b,y+5); c.drawCentredString((a+b)/2,y+4,f'{(b-a)/50:.2f}'.replace('.',','))
# antet
tx,ty=W-330,30
c.setStrokeColorRGB(.1,.1,.1); c.setLineWidth(1); c.rect(tx,ty,310,120)
for yy in [ty+40,ty+80]: c.line(tx,yy,tx+310,yy)
c.setFillColorRGB(.1,.1,.1); c.setFont('DVB',12); c.drawString(tx+10,ty+95,'KARTAL KONUT PROJESİ')
c.setFont('DV',10); c.drawString(tx+10,ty+55,'A BLOK · ZEMİN KAT MİMARİ PLAN')
c.setFont('DVB',11); c.drawString(tx+10,ty+14,'A-101'); c.setFont('DV',10); c.drawString(tx+90,ty+14,'Ölçek 1/50'); c.drawString(tx+190,ty+14,'Rev. 1')
# kuzey oku
c.setFillColorRGB(.2,.2,.2); p=c.beginPath(); p.moveTo(W-60,H-130); p.lineTo(W-70,H-160); p.lineTo(W-60,H-150); p.lineTo(W-50,H-160); p.close(); c.drawPath(p,fill=1,stroke=0); c.setFont('DVB',11); c.drawCentredString(W-60,H-125+4,'K')
c.save()
