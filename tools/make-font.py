# 사이트에 실제로 쓰인 글자만 담은 글꼴을 만든다 (첫 화면 속도). 원본: Pretendard Variable (SIL OFL 1.1)
# 쓰는 법: node build.mjs 뒤에  python tools/make-font.py PretendardVariable.woff2
# 새 글자가 빠져도 화면에서는 CDN의 Pretendard가 대신 나오므로 깨지지 않는다.
import sys, re, glob, html
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
text = ''.join(html.unescape(re.sub(r'<(style|script)[\s\S]*?</\1>', '', open(f, encoding='utf8').read())) for f in glob.glob('dist/**/*.html', recursive=True))
chars = set(text) | set(map(chr, range(32, 127))) | set('·–—“”‘’…→↗✓×')
f = TTFont(sys.argv[1])
f = instancer.instantiateVariableFont(f, {'wght': (400, 800)})
o = subset.Options(); o.flavor = 'woff2'; o.layout_features = ['kern', 'calt', 'ccmp', 'locl', 'mark']; o.hinting = False
s = subset.Subsetter(o); s.populate(unicodes=[ord(c) for c in chars]); s.subset(f)
f.flavor = 'woff2'; f.save('public/a1-sans.woff2')
print(len(chars), '글자')
