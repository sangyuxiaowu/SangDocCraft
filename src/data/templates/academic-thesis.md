<p style="text-align: center; font-size: 18px; font-weight: bold; margin-bottom: 24px;">某某大学毕业（设计）论文独创性声明</p>

本人声明所呈交的毕业（设计）论文是我个人在导师指导下进行的研究工作及取得的研究成果。尽我所知，除了文中特别加以标注和致谢的地方外，论文中不包含其他人已经发表或撰写过的研究成果，也不包含为获得东南大学或其它教育机构的学位或证书而使用过的材料。与我一同工作的同志对本研究所做的任何贡献均已在论文中作了明确的说明并表示了谢意。

<div style="text-align: center;margin-top: 36px;">
    <span>论文作者签名：<u style="display:inline-block; min-width:120px; border-bottom:1px solid currentColor;"></u></span>
    &emsp;&emsp;
    <span>日期：<u style="display:inline-block; min-width:36px; border-bottom:1px solid currentColor;"></u> 年 <u style="display:inline-block; min-width:28px; border-bottom:1px solid currentColor;"></u> 月 <u style="display:inline-block; min-width:28px; border-bottom:1px solid currentColor;"></u> 日</span>
  </div>
</div>

# 摘要

在大语言模型（LLM）驱动的领域知识问答任务中，幻觉问题（Hallucination）与垂直领域长尾知识匮乏一直是制约其实际落地的关键瓶颈。检索增强生成（Retrieval-Augmented Generation, RAG）通过引入外部非结构化知识库，有效缓解了模型内部参数知识的时效性缺陷。

本文针对传统密集检索在面对多跳推理与复杂专业术语时召回率低的问题，提出了一种结合多粒度切块（Multi-granularity Chunking）与倒排-向量混合重排（Hybrid Re-ranking）的知识问答优化架构。实验结果表明，在自建的工业标准规范问答数据集上，本文方法的 Exact Match (EM) 提升了 14.8%，且推理响应时间缩短至 280ms 内。

**关键词**：检索增强生成；大语言模型；知识问答；语义重排；跨模态对齐

# ABSTRACT

Recent advances in large language models (LLMs) have enabled remarkable progress in natural language understanding and generation. However, hallucination and the scarcity of long-tail knowledge in vertical domains remain critical bottlenecks that hinder the practical deployment of LLM-driven knowledge question-answering (QA) systems. Retrieval-Augmented Generation (RAG) addresses the staleness of parametric knowledge by incorporating external unstructured knowledge bases into the generation pipeline.

This paper proposes a knowledge QA optimization architecture that integrates multi-granularity chunking with hybrid inverted-vector re-ranking to mitigate the low-recall problem of conventional dense retrieval in multi-hop reasoning and complex domain-specific terminology. Experimental results on a self-constructed industrial standard QA dataset demonstrate that the proposed method achieves a 14.8% improvement in Exact Match (EM) while reducing the end-to-end inference response time to within 280 ms.

**Keywords**: Retrieval-Augmented Generation; Large Language Models; Knowledge Question Answering; Semantic Re-ranking; Cross-modal Alignment

[TOC]

# 第一章 绪论

## 研究背景与意义
随着深度学习技术的飞速演进，以 Transformer 为基座的预训练模型展现出了令人瞩目的自然语言理解与生成能力。然而，在严肃工程与医疗诊断等高风险场景下，模型输出的不可靠性可能导致严重的决策失误。

## 国内外研究现状
早期研究多关注于基于密集向量检索（Dense Passage Retrieval, DPR）的标准单阶段框架。近期，Lewis 等人提出的基础 RAG 架构展示了参数记忆与非参数记忆结合的优越性...

<!-- caption: 题注文本 -->
```mermaid {h=509}
flowchart TD
    Q[用户原始提问] --> Rewrite[Query 改写与语义扩展]
    Rewrite --> BM25[BM25 关键词检索通道]
    Rewrite --> Vector[Dense Vector 向量检索通道]
    BM25 --> Merge[候选段落混合去重]
    Vector --> Merge
    Merge --> Rerank[Cross-Encoder 交叉重排模型]
    Rerank --> Context[Top-K 精选上下文拼接]
    Context --> LLM[生成式大语言模型]
    LLM --> Output[可信可追溯答案输出]
```

<!-- pagebreak -->

# 第二章 系统核心架构与算法设计

## 倒排与向量混合检索机制
给定查询 $q$ 与文档库 $D = \{d_1, d_2, \dots, d_n\}$，本文采用如下打分融合公式：

$$S(q, d) = \alpha \cdot S_{\text{dense}}(q, d) + (1 - \alpha) \cdot S_{\text{sparse}}(q, d)$$

其中 $\alpha \in [0, 1]$ 为动态可调节的平衡因子。

## 实验结果与对比分析

<!-- caption: 各基线模型在测试集上的性能指标评测对比 -->
| 模型架构 | Hit@3 (%) | Hit@5 (%) | MRR@10 | BLEU-4 | 平均延迟 (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Naive RAG (基准) | 68.2 | 74.5 | 0.612 | 24.1 | 185 |
| Self-RAG | 76.4 | 82.1 | 0.698 | 27.8 | 450 |
| **本文优化模型 (Ours)** | **84.6** | **90.3** | **0.785** | **32.4** | **275** |

# 第三章 总结与展望

## 工作总结

上述标题第三章仅为示例，实际论文报告可根据研究内容按序编排章节，最后一章结论与展望着重总结论文的创新点或新见解及研究展望或建议。

结论是对论文主要研究结果、论点的提炼与概括，应准确、简明、完整、有条理，使人看后就能全面了解论文的意义、目的和工作内容。主要阐述自己的创造性工作及所取得的研究成果在本学术领域中的地位、作用和意义。

结论要严格区分自己取得的成果与导师及他人的科研工作成果。在评价自己的研究工作成果时，要实事求是，除非有足够的证据表明

自己的研究是“首次”的、“领先”的、“填补空白”的，否则应避免使用这些或类似词语。

## 工作展望

展望或建议，是在总结研究工作和现有结论的基础上，对该领域今后的发展方向及重要研究内容进行预测，同时对所获研究结果的应用前景和社会影响加以评价，从而对今后的研究有所启发。

# 参考文献

列出作者直接阅读过或在正文中引用过的文献资料。撰写论文时，需注意引用权威和最新的文献。

参考文献需在引文右上角用方括号“[]”标明序号，如“基本机构[1]”，并在参考文献中列出。每一条参考文献著录均以“.”结束。参考文献要另起一页，一律放在正文之后，不得放在各章节之后。

参考文献采用顺序编码制，需符合《信息与文献 参考文献著录规则》（GB/T 7714-2015）规范要求，文献类型和标识代码为：普通图书[M]、会议录[C]、汇编[G]、报纸[N]、期刊[J]、学位论文[D]、报告[R]、标准[S]、专利[P]、数据库[DB]、计算机程序[CP]、电子公告[EB]、档案[A]、舆图[CM]、数据集[DS]、其他[Z]。

参考文献中主要责任者的个人作者采用姓在前名在后的著录形式，当作者不超过3个时，全部照录。超过3个，著录的前3个作者其后加“,等”（,et al）。欧美著者的名可用缩写字母，缩写名后省略缩写点，姓和缩写名全大写。用汉语拼音书写的人名，姓全大写，名可缩写，取每个汉字拼音的首字母。

参考文献为五号宋体，英文及数字为五号Times New Roman字体，两端对齐。参考文献中的标点符号均为英文标点，常用的参考文献著录项目和格式示例如下：

<!--sdc:scope
p { text-indent: 0; font-size: 9pt; line-height: 1.5; }
-->

- 普通图书

[1]	哈里森, 沃尔德伦. 经济数学与金融数学[M]. 谢远涛, 译. 北京: 中国人民大学出版社, 2012: 235-236.

[2]	程根伟. 1998年长江洪水的成因与减灾对策[M]// 许厚泽, 赵其国. 长江流域洪涝灾害与科技对策. 北京: 科学出版社, 1999: 32-36.

[3]	BAKER S K, JACKSON M E. The future of resource sharing[M]. New York: The Haworth Press, 1995.

[4]	中国图书馆学会. 图书馆学通讯[J]. 1957(l)-1990(4). 北京: 北京图书馆, 1957-1990.

- 学位论文

[5]	张志祥. 间断动力系统的随机扰动及其在守恒律方程中的应用[D]. 北京: 北京大学数学学院, 1998.

[6]	CALMS R B.Infrared spectroscopic studies on solid oxygen [D]. Berkeley: Univ. of California, 1965.

- 专利

[7]	邓一刚. 全智能节电器: 200610171314. [P]. 2006-12-13.

[8]	KOSEKI A, MOMOSE H, KAWAHITO M, et al. Compiler: US828402[P/OL]. 2002-05-25[2002-05-28]. Http://FF&p=1&u=netahtml/PTO/search-bool.html&r=5&f=G&l=50&col=AND&d=PG01&sl=IBM.AS&OS=AN/IBM/RS=AN/IBM.

- 期刊

[9]	袁训来, 陈哲, 肖书海, 等. 蓝田生物群: 一个认识多细胞生物起源和早期演化的新窗口[J]. 科学通报, 2012, 55(34): 3219. 

[10]	李炳穆. 理想的图书馆员和信息专家的素质与形象[J]. 图书情报工作, 2000, (2): 5-8.

[11]	DES MARAIS D J, STRAUSS H, SUMMONS R E, et al. Carbon isotope evidence for the stepwise oxidation of the Proterozoic environment[J]. Nature, 1992. 359: 605-609.

- 电子资源

[12]	中国互联网络信息中心. 第29次中国互联网络发展现状统计报告[R/OL]. (2012-01-16) [2013-03-26]. http//www.cnnic.net.cn/hlwfzyj/hlwxzbg/201201/P020120709345264469680.pdf.

[13]	HOPKINSON A. UNIMARC and metadsta: Dublin core [EB/OL]. (2009-04-22) [2013-03-27]. http://archive.ifla.org.

<!--/sdc:scope-->
 
# 附录A 附录名称

对于一些不宜放入正文中、但作为论文又不可残缺的组成部分或具有重要参考价值的内容，可编入论文的附录中，例如，正文内过于冗长的公式推导、方便他人阅读所需的辅助性数学工具或表格、重复性数据和图表、非常必要的程序说明和程序全文、关键调查问卷或方案等。

附录的格式与正文相同，如有多个附录需依顺序用大写字母A，B，C，……编序号，如附录A，附录B，附录C，……。只有一个附录时也要编序号，即附录A。每个附录应有标题，如：“附录A 参考文献著录规则及注意事项”。

附录一般与论文全文装订在一起，与正文一起编页码。

# 致    谢

学位论文正文和附录之后，一般应放置致谢（后记或说明），主要感谢指导老师和对论文工作有直接贡献和帮助的人士和单位。致谢言语应谦虚诚恳，实事求是。字数一般不超过1000个汉字。

“致谢”用三号黑体加粗居中，两字之间空4个半角空格。致谢内容为小四号宋体，1.5倍行距。