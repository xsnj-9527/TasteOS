"""离线绘制示例版画。重新制图需 Pillow、NumPy 与 Windows 字体。"""
from pathlib import Path
from math import sin, cos, pi, exp
from random import Random
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

out = Path(__file__).resolve().parents[1] / "public/art"
out.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(56)
r = Random(15)
w, h = 1200, 1440
ink, paper = "#202822", "#eee3c7"


def begin(bg):
    global im, d
    im = Image.new("RGB", (w, h), bg)
    d = ImageDraw.Draw(im)


def noise(step):
    m = rng.normal(0, 1, (h // step, w // step)).astype("f")
    return np.asarray(Image.fromarray(m).resize((w, h), Image.Resampling.BICUBIC))


def finish(name):
    # 纸纤维、墨层浓淡和轻微的油墨渗边
    y, x = np.indices((h, w))
    def jitter():
        return np.round(noise(1)*0.75 + noise(5)*1.05 + noise(32)*1.2).astype(int)
    a = np.asarray(im.filter(ImageFilter.GaussianBlur(.7))).astype('f')
    a = a[(y+jitter()).clip(0,h-1), (x+jitter()).clip(0,w-1)]
    grain = noise(1)*14 + noise(3)*8 + noise(7)*4 + noise(38)*3 + noise(150)*4
    grain += (grain > 33)*37 + (grain < -39)*-24
    a += grain[:,:,None] * (1.34 - a.mean(axis=2, keepdims=True)*.003)
    Image.fromarray(a.clip(0,255).astype('uint8')).save(out / (name+".jpg"), quality=92)


def label(x,y,s,size,font="BASKVILL.TTF",fill=ink,anchor="lt"):
    f = ImageFont.truetype("C:/Windows/Fonts/"+font,size)
    d.text((x,y),s,font=f,anchor=anchor,fill=fill)


def curve(pts):
    a,b,c,e = np.array(pts)
    t = np.linspace(0,1,180)[:,None]
    return (1-t)**3*a + 3*t*(1-t)**2*b + 3*t*t*(1-t)*c + t**3*e


def stem(pts, width, col):
    d.line(list(map(tuple,curve(pts))),col,width)


def leaf(pts, width):
    path = curve(pts)
    dx, dy = np.gradient(path,axis=0).T
    t = np.linspace(0,pi,len(dx))
    offset = np.column_stack([-dy,dx])*(width*np.sin(t)**.88*(1+.08*np.sin(9*t))/np.hypot(dx,dy))[:,None]
    d.polygon(list(map(tuple,np.concatenate((path+offset,(path-offset)[::-1])))),ink)
    d.line(list(map(tuple,path[:128])),"#838059",3)


def poppy(x,y,size,tilt):
    def xy(a,rad):
        u,v = cos(a)*rad,sin(a)*rad*.72
        return (x+u*cos(tilt)-v*sin(tilt),y+u*sin(tilt)+v*cos(tilt))
    for n,colour in enumerate(["#e24620","#da3418","#f25321","#c9301a","#ed4618","#f65a21","#de3015"]):
        a = n*pi*2/7
        phase = r.random()*4
        pts = [(x,y)]
        for t in np.linspace(-1,1,250):
            l = size*(1-t**6)**.38*(.91+.08*cos(4*t+phase)+.037*sin(11*t+phase)+.018*cos(23*t)+.009*sin(57*t))
            pts.append(xy(a+t*.74,l))
        d.polygon(pts,colour)
        for _ in range(43):
            b = a+r.uniform(-.53,.53)
            l = r.uniform(.27,.82)*size
            d.line([xy(b,l*.1),xy(b+.05,l)],r.choice(["#e33817","#b73216","#ff6a28"]),r.randint(1,3))
    for _ in range(290):
        a = r.uniform(0,2*pi)
        l = size*(r.uniform(.12,.28)+.04*sin(a*5))
        u,v = xy(a,l)
        d.line([(x,y),(u,v)],ink,4)
        d.ellipse((u-6,v-5,u+6,v+5),ink)
    d.ellipse((x-size*.084,y-size*.075,x+size*.084,y+size*.075),"#b3a458")


begin(paper)
label(64,65,"Papaver",165)
label(1130,82,"F L O R A     /     0 1",24,"times.ttf",anchor="rt")
label(1130,130,"Botanical Studies",37,"timesi.ttf",anchor="rt")
stem([(535,1460),(313,1147),(908,847),(685,520)],21,ink)
stem([(590,1480),(608,1291),(1030,1060),(945,862)],15,ink)
stem([(538,1480),(469,1230),(151,1260),(253,903)],16,ink)
leaf([(521,1350),(504,1235),(214,1129),(347,619)],55)
leaf([(576,1163),(672,941),(802,973),(809,691)],44)
leaf([(665,1302),(870,1149),(1036,1276),(1207,1100)],49)
leaf([(454,1380),(231,1229),(186,1360),(-34,1181)],39)
leaf([(393,1229),(482,1123),(286,993),(478,875)],31)
poppy(272,891,286,.45)
poppy(934,883,243,-.73)
poppy(663,519,429,-.33)
finish("poppy")

# 光线下的灰泥拱廊，远景分色印刷
begin("#532f22")
d.pieslice((62,113,1082,1320),180,360,"#b1693e")
d.rectangle((62,716,1082,1450),"#b1693e")
d.pieslice((186,155,1090,1301),180,360,"#699b9e")
d.rectangle((186,728,1090,1025),"#699b9e")
d.rectangle((186,874,1090,1200),"#21606a")
for i in range(1350):
    xx,yy = r.randint(186,1032),r.randint(875,1100)
    d.line((xx,yy,xx+r.randint(5,58),yy),r.choice(["#4d8382","#93a79b","#173f48"]),r.randint(1,3))
for xx,yy,l,c in [(180,887,863,"#648581"),(185,912,657,"#31585b"),(1030,963,346,"#163f44")]:
    side = 1 if xx < 500 else -1
    pts = [(xx,yy)]
    for i in range(l):
        f = i/l
        pts.append((xx+side*i,yy-(1-f)*(178+sin(f*14)*44+sin(f*31)*15+9*sin(f*70)+r.random()*5)))
    d.polygon(pts,c)
for x,y in [(282,594),(345,682),(936,745)]:
    d.rectangle((x-7,y+28,x+7,1090),ink)
    for i in range(500):
        t = r.random()
        px,py=x+r.gauss(0,9)*t**.5,y+t*372
        l = 3+t**.52*r.uniform(11,41)
        d.ellipse((px-l*.55,py-l,px+l*.55,py+l),ink)
d.rectangle((185,1015,1100,1190),"#f5d49e")
d.rectangle((185,1034,1100,1190),"#c48958")
d.polygon([(0,870),(186,1014),(186,1300),(0,1380)],"#623523")
d.rectangle((0,1172,w,h),"#e3ac71")
d.polygon([(0,1240),(644,1172),(1042,1172),(345,1440),(0,1440)],"#7d4229")
d.polygon([(0,1415),(1048,1172),(1200,1172),(1200,1440),(0,1440)],"#382822")
# 前景的拱形切口与斜影
facade = Image.new("L",im.size,255)
mask = ImageDraw.Draw(facade)
mask.pieslice((63,155,966,1301),180,360,0)
mask.rectangle((63,728,966,h),0)
wall = Image.new("RGB",im.size,"#efbf86")
wd = ImageDraw.Draw(wall)
wd.polygon([(0,0),(0,1330),(1200,340),(1200,0)],"#d58b50")
wd.polygon([(0,0),(0,422),(607,0)],"#793e26")
im.paste(wall,mask=facade)
finish("arcade")

begin("#efe3c8")
blue, dark = "#174886","#102e54"
label(59,62,"MARE",176,"BOD_R.TTF",dark)
label(1130,81,"O N D A     N °   3",25,"times.ttf",dark,"rt")
label(1130,131,"Sole e mare",39,"timesi.ttf",dark,"rt")
d.ellipse((505,293,1045,833),"#e03e1b")
for row in range(3):
    for i in range(20):
        pts = []
        for x in range(-5,w+8,3):
            t = x/w
            y = 745+row*260+i*22
            y += (164-3*i)*sin((t-.39)*pi*2+row*2.75) + 41*sin(t*pi*4+row*2.75)
            pts.append((x,y))
        d.polygon(pts+[(w,h),(0,h)], [blue,dark,blue][row])
        if i > 0:
            d.line(pts,"#ede1c7",max(2,13-i//2))
finish("mare")
