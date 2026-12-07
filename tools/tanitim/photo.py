import numpy as np, random
from PIL import Image, ImageDraw, ImageFilter
random.seed(4); np.random.seed(4)
W,H=1600,1200
base=np.ones((H,W,3))*np.array([214,206,190])
n=np.random.normal(0,1,(H//8,W//8)); n=np.array(Image.fromarray(((n+3)/6*255).clip(0,255).astype('uint8')).resize((W,H),Image.BICUBIC))/255-0.5
fine=np.random.normal(0,6,(H,W))
img=base+ (n*28+fine)[...,None]
# ışık gradyanı
yy,xx=np.mgrid[0:H,0:W]; g=1-0.25*(((xx-W*0.3)/W)**2+((yy-H*0.2)/H)**2)
img=(img*g[...,None]).clip(0,255).astype('uint8')
im=Image.fromarray(img)
d=ImageDraw.Draw(im)
# çatlak
def crack(x,y,ang,length,w,depth=0):
    pts=[(x,y)]
    for i in range(int(length/12)):
        ang+=random.uniform(-0.22,0.22)+(0.85-ang)*0.08; x+=12*np.cos(ang); y+=12*np.sin(ang); pts.append((x,y))
        if depth<2 and random.random()<0.025: crack(x,y,ang+random.choice([-1,1])*random.uniform(0.5,1.1),length*0.35,max(1,w-2),depth+1)
    for i in range(len(pts)-1):
        ww=max(1,int(w*(1-i/len(pts))+1))
        d.line([pts[i],pts[i+1]],fill=(70,62,52),width=ww)
crack(260,180,0.85,1500,7)
im=im.filter(ImageFilter.GaussianBlur(0.8))
# bant: ölçü metre parçası
im.save('/tmp/vid/catlak.jpg',quality=88)
