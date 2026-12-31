//
//  m3_module.c
//
//  Created by Steven Massey on 5/7/19.
//  Copyright © 2019 Steven Massey. All rights reserved.
//
// Copyright 2024 The Lynx Authors. All rights reserved.
// Licensed under the Apache License Version 2.0 that can be found in the
// LICENSE file in the root directory of this source tree.

#include "m3_env.h"
#include "m3_exception.h"

void Module_FreeFunctions(IM3Module i_module) {
  for (u32 i = 0; i < i_module->numFunctions; ++i) {
    IM3Function func = &i_module->functions[i];
    Function_Release(func);
  }
}

void m3_FreeModule(IM3Module i_module) {
  if (M3_UNLIKELY(!i_module)) return;

  m3log(module, "freeing module: %s (funcs: %d; segments: %d)", i_module->name,
        i_module->numFunctions, i_module->numDataSegments);

  Module_FreeFunctions(i_module);

  m3_Free(i_module->functions);
  // m3_Free (i_module->imports);
  m3_Free(i_module->funcTypes);
  m3_Free(i_module->dataSegments);
  // <Primjs begin>
  if (i_module->table) {
    /* 从共享导入表的链接链表中摘除自己（可能多个实例共享同一表）。
     * 原实现无条件 table->mod = NULL，会把其它仍存活的链接模块的
     * grow 同步一起破坏。 */
    IM3Table t = i_module->table;
    if (t->mod == i_module) {
      t->mod = i_module->table_link_next;
    } else {
      IM3Module prev = t->mod;
      while (prev && prev->table_link_next != i_module)
        prev = prev->table_link_next;
      if (prev) prev->table_link_next = i_module->table_link_next;
    }
    i_module->table_link_next = NULL;
    i_module->table = NULL;
    i_module->tableElems = NULL;
    t->info.tableName = NULL;
  } else {
    // If a table is detached or no table exported/imported
    // at all, table elements array is released here.
    m3_Free(i_module->tableElems);
  }
  /* 本地多表数组在任何分支都要释放——2026-12-31 修复：原实现仅在上面的
   * else 分支释放，table 0 为导入/导出表时本地表 1..n 的数组泄漏。 */
  for (u32 t = 1; t < i_module->numTables; ++t)
    m3_Free(i_module->extraTableElems[t - 1]);
  // Always release tableImportInfo & tableName.
  /* 2026-12-31 修复：tableImportInfo/memoryImportInfo 内部的
   * moduleUtf8/fieldUtf8 此前从未释放（每次解析含表/内存导入的模块
   * 泄漏两段字符串），改用 FreeImportInfo 统一释放。 */
  if (i_module->tableImportInfo) {
    FreeImportInfo(i_module->tableImportInfo);
    m3_Free(i_module->tableImportInfo);
  }
  if (i_module->memoryImportInfo) {
    FreeImportInfo(i_module->memoryImportInfo);
    m3_Free(i_module->memoryImportInfo);
  }
  m3_Free(i_module->tableInfo.tableName);

  for (u32 i = 0; i < i_module->numPassiveElems; ++i)
    m3_Free(i_module->passiveElems[i]);

  // <Primjs end>
  for (u32 i = 0; i < i_module->numGlobals; ++i) {
    m3_Free(i_module->globals[i].name);
    FreeImportInfo(&(i_module->globals[i].import));
  }
  m3_Free(i_module->globals);

  IM3Memory memory = i_module->memory;

  /* 2026-12-31 复审计修复：原判定「无导入且无导出名才 FreeMemory，否则
   * UnLink」对「仅 parse 未实例化」的模块（qjs_wasm_new_module 双重解析的
   * 第一次、以及从未实例化的 Module 对象）错误走 UnLink——M3Memory 结构
   * 既无 JS Memory 包装接管（包装只为 Instance 级导出/导入创建）又无人
   * 释放，每 parse 一次泄漏 sizeof(M3Memory)。改为按 mallocated 判定：
   * 已实例化（mallocated 非 NULL，pages 由 JS 导入/导出包装共管）走
   * UnLink 交给包装 finalizer；仅 parse 或本地无导出则模块全权释放。 */
  if (memory && memory->mallocated &&
      (i_module->memoryImportInfo || i_module->memoryNameCount))
    m3_UnLinkMemory(i_module, memory);
  else
    m3_FreeMemory(memory);

  for (uint8_t i = 0; i < i_module->memoryNameCount; i++) {
    m3_Free(i_module->memoryNames[i]);
  }
  /* 2026-12-31 复审计修复：memoryNames 数组本体此前从未释放
   * （ParseSection_Export realloc 的 cstr_t* 动态数组） */
  m3_Free(i_module->memoryNames);
  i_module->memoryNames = NULL;
  i_module->memoryNameCount = 0;

  /* memoryImportInfo 已在上方与字符串一并释放（2026-12-31 修复） */

  M3ExportedFunction* target = i_module->exportedFuncs;
  M3ExportedFunction* temp = NULL;
  while (target) {
    temp = target->next;
    m3_Free(target);
    target = temp;
  }

  m3_Free(i_module);
}

M3Result Module_AddGlobal(IM3Module io_module, IM3Global* o_global, u8 i_type,
                          bool i_mutable, bool i_isImported) {
  _try {
    u32 index = io_module->numGlobals++;
    io_module->globals = m3_ReallocArray(M3Global, io_module->globals,
                                         io_module->numGlobals, index);
    _throwifnull(io_module->globals);
    M3Global* global = &io_module->globals[index];

    global->type = i_type;
    global->imported = i_isImported;
    global->isMutable = i_mutable;

    if (o_global) *o_global = global;
  }
_catch:
  return result;
}

M3Result Module_PreallocFunctions(IM3Module io_module, u32 i_totalFunctions) {
  _try {
    if (i_totalFunctions > io_module->allFunctions) {
      io_module->functions =
          m3_ReallocArray(M3Function, io_module->functions, i_totalFunctions,
                          io_module->allFunctions);
      io_module->allFunctions = i_totalFunctions;
      _throwifnull(io_module->functions);
    }
  }
_catch:
  return result;
}

M3Result Module_AddFunction(IM3Module io_module, u32 i_typeIndex,
                            IM3ImportInfo i_importInfo) {
  _try {
    u32 index = io_module->numFunctions++;
    _(Module_PreallocFunctions(io_module, io_module->numFunctions));

    _throwif("type sig index out of bounds",
             i_typeIndex >= io_module->numFuncTypes);

    IM3FuncType ft = io_module->funcTypes[i_typeIndex];

    IM3Function func = Module_GetFunction(io_module, index);
    func->funcType = ft;

#ifdef DEBUG
    func->index = index;
#endif

    if (i_importInfo and func->numNames == 0) {
      func->import = *i_importInfo;
      func->names[0] = i_importInfo->fieldUtf8;
      func->numNames = 1;
    }

    m3log(module, "   added function: %3d; sig: %d", index, i_typeIndex);
  }
_catch:
  return result;
}

#ifdef DEBUG
void Module_GenerateNames(IM3Module i_module) {
  for (u32 i = 0; i < i_module->numFunctions; ++i) {
    IM3Function func = &i_module->functions[i];

    if (func->numNames == 0) {
      char* buff = m3_AllocArray(char, 16);
      snprintf(buff, 16, "$func%d", i);
      func->names[0] = buff;
      func->numNames = 1;
    }
  }
  for (u32 i = 0; i < i_module->numGlobals; ++i) {
    IM3Global global = &i_module->globals[i];

    if (global->name == NULL) {
      char* buff = m3_AllocArray(char, 16);
      snprintf(buff, 16, "$global%d", i);
      global->name = buff;
    }
  }
}
#endif

IM3Function Module_GetFunction(IM3Module i_module, u32 i_functionIndex) {
  IM3Function func = NULL;

  if (i_functionIndex < i_module->numFunctions) {
    func = &i_module->functions[i_functionIndex];
    // func->module = i_module;
  }

  return func;
}

const char* m3_GetModuleName(IM3Module i_module) {
  if (!i_module || !i_module->name) return ".unnamed";

  return i_module->name;
}

void m3_SetModuleName(IM3Module i_module, const char* name) {
  if (i_module) i_module->name = name;
}

IM3Runtime m3_GetModuleRuntime(IM3Module i_module) {
  return i_module ? i_module->runtime : NULL;
}
