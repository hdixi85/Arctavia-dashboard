"""Arctavia app-ikonok generálása a honlap logójáról (2026-11-30) lemért, kiegyenesített geometriából.
Színek: narancs #FF8046, sáv #101923 (a honlap theme-color-ja). Futtatás: python3 design/arctavia-ikon.py → public/icons/*
Ha meglesz az eredeti logófájl, azzal érdemes lecserélni."""
import cv2, numpy as np
from PIL import Image
A_OUT=np.array([(82,64),(107,64),(167,212),(141,212),(123.6,169),(68,169),(52,212),(27,212)],float)
A_HOLE=np.array([(94.5,94),(115.5,147),(74.3,147)],float)
BAR_P=np.array([(157,169),(88,194),(97,222),(166,197)],float)
O=[(A_OUT,False),(A_HOLE,True)]; B=[(BAR_P,False)]
allpts=np.vstack([A_OUT,BAR_P]); x0,y0=allpts.min(0); x1,y1=allpts.max(0)
ORANGE=np.array([255,128,70]); BAR=np.array([16,25,35])
def mask(lst,N,sc,ox,oy):
    m=np.zeros((N,N),np.uint8)
    for p,hole in lst:
        if not hole: cv2.fillPoly(m,[np.round(p*sc+[ox,oy]).astype(np.int32)],255)
    for p,hole in lst:
        if hole: cv2.fillPoly(m,[np.round(p*sc+[ox,oy]).astype(np.int32)],0)
    return (m>0)[...,None]
def render(size, frac, path):
    S=8; N=size*S
    yy,xx=np.mgrid[0:N,0:N]; d=np.sqrt((xx-N/2)**2+(yy-N*0.45)**2)/(N*0.75)
    c0=np.array([44,49,54]); c1=np.array([26,31,38]); t=np.clip(d,0,1)[...,None]
    canvas=c0*(1-t)+c1*t
    w,h=x1-x0,y1-y0; sc=frac*N/max(w,h); ox=(N-w*sc)/2-x0*sc; oy=(N-h*sc)/2-y0*sc
    canvas=np.where(mask(O,N,sc,ox,oy),ORANGE,canvas)
    canvas=np.where(mask(B,N,sc,ox,oy),BAR,canvas)
    Image.fromarray(canvas.astype(np.uint8)).resize((size,size),Image.LANCZOS).save(path)
for s,f,n in [(512,.62,'icon-512.png'),(192,.62,'icon-192.png'),(180,.62,'apple-touch-icon.png'),(512,.46,'icon-512-maskable.png'),(32,.7,'favicon-32.png')]:
    render(s,f,'public/icons/'+n)
