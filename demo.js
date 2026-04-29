import React, { useState, useEffect, useRef } from 'react';
import { Play, Plus, PauseCircle, Cpu, Server, Activity, RefreshCw, Zap, Layers } from 'lucide-react';

export default function GMPVisualizer() {
  // 狀態定義
  const [globalQueue, setGlobalQueue] = useState([]);
  const [ps, setPs] = useState([
    { id: 0, mId: 0, runningG: null, localQueue: [] },
    { id: 1, mId: 1, runningG: null, localQueue: [] }
  ]);
  const [ms, setMs] = useState([
    { id: 0, state: 'running' }, // running, idle, blocked
    { id: 1, state: 'running' },
    { id: 2, state: 'idle' }     // 備用 M
  ]);
  const [nextGId, setNextGId] = useState(1);
  const [logs, setLogs] = useState(["🚀 系統初始化完成：建立 2 個 P (邏輯處理器)，3 個 M (OS 執行緒，1個備用空閒)。"]);
  const logsEndRef = useRef(null);

  // 自動捲動日誌
  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  const addLog = (msg) => {
    setLogs(prev => [...prev, `${new Date().toLocaleTimeString('en-US', { hour12: false })} - ${msg}`]);
  };

  // 動作：新增 Goroutine
  const handleAddG = () => {
    const newG = { id: nextGId };
    setNextGId(prev => prev + 1);

    // 嘗試放入 P 的本地佇列 (限制最大長度為 4)
    let addedToLocal = false;
    const newPs = [...ps];
    
    // 優先放進較空閒的 P
    newPs.sort((a, b) => a.localQueue.length - b.localQueue.length);
    
    for (let p of newPs) {
      if (p.localQueue.length < 4) {
        p.localQueue.push(newG);
        addedToLocal = true;
        addLog(`🟢 新增 G${newG.id} 到 P${p.id} 的本地佇列。`);
        break;
      }
    }

    if (!addedToLocal) {
      setGlobalQueue(prev => [...prev, newG]);
      addLog(`🌐 所有 P 的本地佇列已滿，G${newG.id} 被放入全域佇列 (Global Queue)。`);
    }

    // 依照 ID 排序回去，維持 UI 穩定
    newPs.sort((a, b) => a.id - b.id);
    setPs(newPs);
  };

  // 動作：執行一個時間片 (Tick)
  const handleTick = () => {
    let newPs = JSON.parse(JSON.stringify(ps)); // Deep copy
    let newGlobalQueue = [...globalQueue];
    let stepLogs = [];

    newPs.forEach(p => {
      // 1. 如果有正在執行的 G，讓它執行完成 (這裡簡化為 1 tick 就完成)
      if (p.runningG) {
        stepLogs.push(`✅ G${p.runningG.id} 在 P${p.id} 上執行完畢並銷毀。`);
        p.runningG = null;
      }

      // 2. 如果 P 沒有綁定 M，或者 M 阻塞了，P 不能執行 G
      const attachedM = ms.find(m => m.id === p.mId);
      if (!attachedM || attachedM.state === 'blocked') {
        return; 
      }

      // 3. 嘗試從本地佇列獲取新的 G
      if (p.localQueue.length > 0) {
        p.runningG = p.localQueue.shift();
        stepLogs.push(`▶️ P${p.id} 從本地佇列取出 G${p.runningG.id} 開始執行。`);
      } 
      // 4. 本地佇列為空，觸發 Work Stealing 或從全域佇列拿
      else {
        // 先嘗試從全域佇列拿
        if (newGlobalQueue.length > 0) {
          p.runningG = newGlobalQueue.shift();
          stepLogs.push(`🌍 P${p.id} 本地為空，從全域佇列獲取 G${p.runningG.id}。`);
        } 
        // 全域也沒有，嘗試 Work Stealing (工作竊取)
        else {
          const victim = newPs.find(v => v.id !== p.id && v.localQueue.length > 1);
          if (victim) {
            // 偷取一半的 G
            const stealCount = Math.floor(victim.localQueue.length / 2);
            const stolen = victim.localQueue.splice(-stealCount, stealCount);
            p.localQueue.push(...stolen);
            p.runningG = p.localQueue.shift(); // 立刻執行一個
            stepLogs.push(`🥷 Work Stealing: P${p.id} 從 P${victim.id} 竊取了 ${stealCount} 個 G！並開始執行 G${p.runningG.id}。`);
          }
        }
      }
    });

    if (stepLogs.length > 0) {
      stepLogs.forEach(log => addLog(log));
    } else {
      addLog(`💤 系統閒置中，沒有 G 需要執行。`);
    }

    setPs(newPs);
    setGlobalQueue(newGlobalQueue);
  };

  // 動作：模擬系統呼叫阻塞 (Handoff 機制)
  const handleSyscallBlock = () => {
    let newPs = JSON.parse(JSON.stringify(ps));
    let newMs = JSON.parse(JSON.stringify(ms));
    let blockedOccurred = false;

    // 找一個正在執行的 P
    for (let p of newPs) {
      if (p.runningG && p.mId !== null) {
        const currentMId = p.mId;
        
        // 1. 將當前的 M 設為阻塞
        const mIndex = newMs.findIndex(m => m.id === currentMId);
        newMs[mIndex].state = 'blocked';
        
        // 2. 尋找空閒的 M 進行 Handoff
        let idleMIndex = newMs.findIndex(m => m.state === 'idle');
        
        // 如果沒有空閒的 M，Go Runtime 會建立一個新的 M (這裡我們動態新增)
        if (idleMIndex === -1) {
          const newMId = newMs.length;
          newMs.push({ id: newMId, state: 'running' });
          p.mId = newMId;
          addLog(`⚠️ 系統呼叫阻塞：M${currentMId} 被 G${p.runningG.id} 阻塞。沒有空閒 M，系統建立新的 M${newMId}。`);
          addLog(`🔄 Handoff 機制觸發：P${p.id} 解除綁定 M${currentMId}，重新綁定到新 M${newMId} 繼續處理本地佇列。`);
        } else {
          newMs[idleMIndex].state = 'running';
          p.mId = newMs[idleMIndex].id;
          addLog(`⚠️ 系統呼叫阻塞：M${currentMId} 被 G${p.runningG.id} 阻塞。`);
          addLog(`🔄 Handoff 機制觸發：P${p.id} 解除綁定 M${currentMId}，接管空閒的 M${newMs[idleMIndex].id}。`);
        }
        
        blockedOccurred = true;
        break; // 每次只模擬一個阻塞
      }
    }

    if (!blockedOccurred) {
      addLog(`❌ 找不到正在執行 G 的 P，無法模擬阻塞。`);
      return;
    }

    setPs(newPs);
    setMs(newMs);
  };

  // 動作：解除阻塞的 M
  const handleUnblock = () => {
    let newMs = JSON.parse(JSON.stringify(ms));
    let unblocked = false;

    newMs.forEach(m => {
      if (m.state === 'blocked') {
        m.state = 'idle'; // 回到空閒狀態 (放回閒置池)
        addLog(`🔓 M${m.id} 系統呼叫完成，解除阻塞，變為空閒狀態 (Idle)。`);
        unblocked = true;
      }
    });

    if (!unblocked) {
      addLog(`ℹ️ 目前沒有被阻塞的 M。`);
    } else {
      setMs(newMs);
    }
  };

  // 動作：重置
  const handleReset = () => {
    setGlobalQueue([]);
    setPs([
      { id: 0, mId: 0, runningG: null, localQueue: [] },
      { id: 1, mId: 1, runningG: null, localQueue: [] }
    ]);
    setMs([
      { id: 0, state: 'running' },
      { id: 1, state: 'running' },
      { id: 2, state: 'idle' }
    ]);
    setNextGId(1);
    setLogs(["🧹 系統已重置。"]);
  };

  return (
    <div className="min-h-screen bg-gray-50 text-gray-800 p-6 font-sans">
      <div className="max-w-6xl mx-auto space-y-6">
        
        {/* Header */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100 flex justify-between items-center">
          <div>
            <h1 className="text-3xl font-bold text-indigo-900 flex items-center gap-3">
              <Server className="w-8 h-8 text-indigo-500" />
              Go 語言 GMP 排程模型
            </h1>
            <p className="text-gray-500 mt-2">
              <span className="font-semibold text-green-600">G (Goroutine)</span> 協程 | 
              <span className="font-semibold text-blue-600 ml-2">M (Machine)</span> 作業系統執行緒 | 
              <span className="font-semibold text-orange-500 ml-2">P (Processor)</span> 邏輯處理器/上下文
            </p>
          </div>
          <div className="flex gap-2">
            <button onClick={handleAddG} className="flex items-center gap-2 bg-green-500 hover:bg-green-600 text-white px-4 py-2 rounded-lg font-medium transition-colors">
              <Plus className="w-4 h-4" /> 產生 Goroutine
            </button>
            <button onClick={handleTick} className="flex items-center gap-2 bg-indigo-500 hover:bg-indigo-600 text-white px-4 py-2 rounded-lg font-medium transition-colors shadow-md shadow-indigo-200">
              <Play className="w-4 h-4" /> 執行排程 (Tick)
            </button>
            <button onClick={handleSyscallBlock} className="flex items-center gap-2 bg-red-500 hover:bg-red-600 text-white px-4 py-2 rounded-lg font-medium transition-colors">
              <PauseCircle className="w-4 h-4" /> 模擬系統阻塞
            </button>
            <button onClick={handleUnblock} className="flex items-center gap-2 bg-yellow-500 hover:bg-yellow-600 text-white px-4 py-2 rounded-lg font-medium transition-colors">
              <Zap className="w-4 h-4" /> 解除阻塞
            </button>
            <button onClick={handleReset} className="flex items-center justify-center bg-gray-200 hover:bg-gray-300 text-gray-700 w-10 h-10 rounded-lg transition-colors ml-2">
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          
          {/* 左側與中間：視覺化區域 */}
          <div className="lg:col-span-2 space-y-6">
            
            {/* Global Queue */}
            <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100">
              <h2 className="text-lg font-bold text-gray-700 mb-3 flex items-center gap-2">
                <Server className="w-5 h-5 text-gray-400" /> 
                全域佇列 (Global Queue)
              </h2>
              <div className="min-h-[60px] bg-gray-100 rounded-xl p-3 flex flex-wrap gap-2 border border-gray-200 border-dashed">
                {globalQueue.length === 0 ? (
                  <span className="text-gray-400 text-sm flex items-center w-full justify-center">目前為空</span>
                ) : (
                  globalQueue.map(g => (
                    <div key={`g-${g.id}`} className="bg-green-100 border border-green-300 text-green-800 px-3 py-1.5 rounded-lg text-sm font-bold shadow-sm animate-pulse">
                      G{g.id}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Processors */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {ps.map((p) => {
                const attachedM = ms.find(m => m.id === p.mId);
                return (
                  <div key={`p-${p.id}`} className="bg-white rounded-2xl shadow-sm border-2 border-orange-200 overflow-hidden relative">
                    {/* P Header */}
                    <div className="bg-orange-50 px-5 py-3 border-b border-orange-100 flex justify-between items-center">
                      <div className="flex items-center gap-2">
                        <div className="bg-orange-500 text-white w-8 h-8 rounded-full flex items-center justify-center font-bold">P{p.id}</div>
                        <span className="font-semibold text-orange-900">邏輯處理器</span>
                      </div>
                    </div>

                    <div className="p-5 space-y-4 relative">
                      {/* Attached M */}
                      <div className={`p-3 rounded-xl border flex items-center justify-between ${attachedM ? (attachedM.state === 'running' ? 'bg-blue-50 border-blue-200' : 'bg-red-50 border-red-200') : 'bg-gray-50 border-gray-200 dashed'}`}>
                        <div className="flex items-center gap-2">
                          <Cpu className={`w-5 h-5 ${attachedM ? (attachedM.state === 'running' ? 'text-blue-500' : 'text-red-500') : 'text-gray-400'}`} />
                          <span className={`font-semibold ${attachedM ? 'text-blue-800' : 'text-gray-500'}`}>
                            {attachedM ? `M${attachedM.id} (執行緒)` : '無綁定 M'}
                          </span>
                        </div>
                        {attachedM && attachedM.state === 'blocked' && (
                          <span className="text-xs bg-red-100 text-red-700 px-2 py-1 rounded font-bold animate-bounce">阻塞中</span>
                        )}
                      </div>

                      {/* Running G */}
                      <div className="flex items-center gap-4">
                        <div className="text-sm font-medium text-gray-500 w-16">執行中:</div>
                        <div className="flex-1 h-14 border-2 border-dashed border-gray-200 rounded-xl flex items-center justify-center bg-gray-50">
                          {p.runningG ? (
                            <div className="bg-green-500 text-white px-6 py-2 rounded-lg font-bold shadow-md shadow-green-200 flex items-center gap-2">
                              <Activity className="w-4 h-4 animate-spin" />
                              G{p.runningG.id}
                            </div>
                          ) : (
                            <span className="text-gray-400 text-sm">閒置</span>
                          )}
                        </div>
                      </div>

                      {/* Local Queue */}
                      <div>
                        <div className="text-sm font-medium text-gray-500 mb-2 flex justify-between">
                          <span>本地佇列 (LRQ)</span>
                          <span>{p.localQueue.length}/4</span>
                        </div>
                        <div className="h-16 bg-gray-100 rounded-xl p-2 flex gap-2 overflow-x-auto border border-gray-200">
                          {p.localQueue.map(g => (
                            <div key={`lq-${p.id}-${g.id}`} className="min-w-[40px] h-full bg-green-100 border border-green-300 text-green-800 rounded-lg flex items-center justify-center font-bold shadow-sm">
                              G{g.id}
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* M Thread Pool (Idle/Blocked) */}
            <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-100">
              <h2 className="text-lg font-bold text-gray-700 mb-3 flex items-center gap-2">
                <Layers className="w-5 h-5 text-blue-400" /> 
                作業系統執行緒池 (M Pool)
              </h2>
              <div className="flex flex-wrap gap-3">
                {ms.map(m => {
                  const isAttached = ps.some(p => p.mId === m.id);
                  return (
                    <div key={`m-${m.id}`} className={`px-4 py-2 rounded-xl border flex flex-col items-center justify-center min-w-[80px]
                      ${m.state === 'running' && isAttached ? 'bg-blue-50 border-blue-200 text-blue-700' : ''}
                      ${m.state === 'idle' ? 'bg-gray-50 border-gray-300 text-gray-500' : ''}
                      ${m.state === 'blocked' ? 'bg-red-50 border-red-300 text-red-700' : ''}
                    `}>
                      <span className="font-bold text-lg mb-1">M{m.id}</span>
                      <span className="text-xs font-medium uppercase">
                        {isAttached && m.state === 'running' ? '執行中' : m.state === 'idle' ? '空閒' : '阻塞'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

          </div>

          {/* 右側：日誌與說明 */}
          <div className="bg-gray-900 rounded-2xl shadow-lg flex flex-col h-[calc(100vh-120px)] lg:h-auto overflow-hidden">
            <div className="bg-gray-800 p-4 border-b border-gray-700">
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                <Activity className="w-5 h-5 text-green-400" />
                排程狀態日誌
              </h2>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-2 text-sm font-mono">
              {logs.map((log, index) => (
                <div key={index} className="text-gray-300 pb-2 border-b border-gray-800 last:border-0">
                  {log}
                </div>
              ))}
              <div ref={logsEndRef} />
            </div>
            
            {/* 說明區域 */}
            <div className="bg-gray-800 p-4 border-t border-gray-700 text-xs text-gray-400 space-y-2">
              <p><strong className="text-gray-200">📌 Work Stealing (工作竊取)：</strong> 當 P 的本地佇列空了，它會嘗試從全域佇列拿 G，或從其他 P 偷取一半的 G 來執行，確保 CPU 不閒置。</p>
              <p><strong className="text-gray-200">📌 Handoff (交接機制)：</strong> 當正在執行的 G 呼叫了系統呼叫導致 OS 執行緒 (M) 阻塞時，P 會立刻與 M 解綁，並尋找或建立一個新的 M 繼續執行本地佇列中其他的 G。</p>
            </div>
          </div>

        </div>
      </div>
    </div>
  );
}
